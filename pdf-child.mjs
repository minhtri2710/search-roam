// Reads one PDF in a process of its own, which pdf.ts starts: a file that is too much for it ends this process and no
// other. The PDF is untrusted: nothing in it is run and no font or image of it is loaded, and Node's permissions leave
// this process only the plugin's own files to read. It comes in on stdin; what was read goes out on stdout as JSON.
import { buffer } from "node:stream/consumers";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

/** What pdf.ts takes as "needs too much memory". */
const TOO_MUCH = 3;

if (isMainThread) {
	const [pagesMax, textMax, memoryMax] = process.argv.slice(2).map(Number);
	const bytes = new Uint8Array(await buffer(process.stdin));
	// Parsing blocks its thread, and what it unpacks lies outside the heap that Node can limit: this thread watches.
	setInterval(() => {
		if (process.memoryUsage.rss() > memoryMax * 1_000_000) process.exit(TOO_MUCH);
	}, 10);
	// pdf.ts ends this process sooner, unless it was ended itself.
	setTimeout(() => process.exit(1), 20_000);
	const thread = new Worker(new URL(import.meta.url), { workerData: { bytes, pagesMax, textMax } });
	thread.once("message", (told) => {
		// Ends only once the pipe took it all.
		process.stdout.write(JSON.stringify(told), () => process.exit(0));
	});
	thread.once("error", (error) => process.exit(error?.code === "ERR_WORKER_OUT_OF_MEMORY" ? TOO_MUCH : 1));
} else {
	const { getDocumentProxy } = await import("unpdf");
	const { bytes, pagesMax, textMax } = workerData;
	const options = {
		isEvalSupported: false,
		enableXfa: false,
		disableFontFace: true,
		useSystemFonts: false,
		verbosity: 0,
	};
	try {
		const pdf = await getDocumentProxy(bytes, options);
		let text = "";
		let read = 0;
		while (read < Math.min(pdf.numPages, pagesMax) && text.length < textMax) {
			const { items } = await (await pdf.getPage(++read)).getTextContent();
			const page = items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
			if (page) text += (text && "\n\n") + page;
		}
		const cut = read < pdf.numPages || text.length > textMax;
		parentPort.postMessage({ text: text.slice(0, textMax).trim(), read, pages: pdf.numPages, cut });
	} catch (error) {
		parentPort.postMessage({ failed: error?.name === "PasswordException" ? "locked" : "damaged" });
	}
}
