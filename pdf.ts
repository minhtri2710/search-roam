// The text of a PDF, read in a process of its own (pdf-child.mjs), so that its time and memory have a real end.
import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { WebError } from "./network.ts";

const PAGES_MAX = 200;
const TEXT_MAX = 500_000;
const TIME_MAX_MS = 15_000;
/** The exit code of pdf-child.mjs at its memory limit. */
const TOO_MUCH = 3;
/** Of the whole process, Node's own 60 MB or so included. */
const MEMORY_MAX_MB = 400;

type Told =
	| { failed: "locked" | "damaged" }
	| { failed?: undefined; text: string; read: number; pages: number; cut: boolean };

let free: Promise<unknown> = Promise.resolve();
/** Reads one PDF after the other, so that the memory limit is that of all. `child`: where pdf-child.mjs is. */
export async function pdfText(bytes: Uint8Array, child: string, signal?: AbortSignal) {
	const cancelled = Promise.withResolvers<never>();
	cancelled.promise.catch(() => {});
	const cancel = () => cancelled.reject(new WebError("Cancelled."));
	signal?.addEventListener("abort", cancel);
	if (signal?.aborted) cancel();
	const before = free;
	const done = Promise.withResolvers<void>();
	free = before.then(() => done.promise);
	try {
		await Promise.race([before, cancelled.promise]);
		return await readOne(bytes, child, cancelled.promise);
	} finally {
		signal?.removeEventListener("abort", cancel);
		done.resolve();
	}
}

async function readOne(bytes: Uint8Array, child: string, cancelled: Promise<never>) {
	const script = await realpath(child);
	const may = ["--permission", `--allow-fs-read=${dirname(script)}`, "--allow-worker"];
	const limits = [PAGES_MAX, TEXT_MAX, MEMORY_MAX_MB].map(String);
	const reader = spawn(process.execPath, [...may, "--no-warnings", script, ...limits], {
		...{ env: {}, stdio: ["pipe", "pipe", "ignore"] },
	});
	const ended = Promise.withResolvers<boolean>();
	const late = Promise.withResolvers<never>();
	const timer = setTimeout(
		() => late.reject(new WebError("Time limit: this PDF takes too long to read.")),
		TIME_MAX_MS,
	);
	// Ended by a signal before it was told to: Node aborts where it gets no more memory.
	reader.once("close", (code, signal) => ended.resolve(code === TOO_MUCH || signal !== null));
	reader.once("error", () => {
		late.reject(new WebError("PDFs can't be read on this machine now: the process for it did not start."));
		ended.resolve(false);
	});
	late.promise.catch(() => {});
	try {
		const chunks: Buffer[] = [];
		reader.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
		// A child that ended early closes its stdin.
		reader.stdin?.on("error", () => {});
		reader.stdin?.end(bytes);
		const tooMuch = await Promise.race([late.promise, cancelled, ended.promise]);
		if (tooMuch) throw new WebError("This PDF can't be read: it needs too much memory.");
		const told = toldBy(Buffer.concat(chunks).toString());
		if (told.failed === "locked") throw new WebError("This PDF is locked with a password.");
		if (told.failed) throw new WebError("This PDF is damaged or not a PDF.");
		const { text, read, pages, cut } = told;
		if (!text) throw new WebError("This PDF holds no text, only images perhaps: reading those is not supported.");
		const note = cut
			? `Only the first ${read} of ${pages} pages were read, up to ${TEXT_MAX} characters.`
			: undefined;
		return { text, note };
	} finally {
		clearTimeout(timer);
		reader.kill("SIGKILL");
		await ended.promise;
	}
}

function toldBy(text: string): Told {
	try {
		return JSON.parse(text);
	} catch {
		throw new WebError("This PDF can't be read: the process that reads it failed.");
	}
}
