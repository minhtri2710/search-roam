import { Parser } from "htmlparser2";
import { githubPath, readGitHub } from "./github.ts";
import { request, WebError } from "./network.ts";
import { pdfText } from "./pdf.ts";

function visible(html: string) {
	const parts: string[] = [];
	let hidden = 0;
	let depth = 0;
	const skip = new Set(["style", "script", "template", "noscript", "head", "svg"]);
	const blocks = new Set(["p", "div", "br", "li", "tr", "td", "h1", "h2", "h3", "h4", "section", "article"]);
	new Parser({
		onopentagname(name) {
			if (++depth > 256) throw new WebError("HTML nesting limit: more than 256 levels.");
			if (skip.has(name)) hidden++;
			if (blocks.has(name)) parts.push(" ");
		},
		onclosetag(name) {
			depth--;
			if (skip.has(name)) hidden--;
			if (blocks.has(name)) parts.push(" ");
		},
		ontext(value) {
			if (!hidden) parts.push(value);
		},
	}).end(html);
	return parts.join("").replace(/\s+/g, " ").trim();
}

async function load(url: URL, pdfChild: string, signal?: AbortSignal): Promise<{ text: string; note?: string }> {
	const github = githubPath(url);
	let note: string | undefined;
	if (github) {
		// Without an API the address of a repository, which may be a page of GitHub's own, can still be read as a page.
		const read = await readGitHub(github, signal).catch((error) => {
			if (github.kind !== "repo" || !(error instanceof WebError) || !error.message.startsWith("GitHub rate limit"))
				throw error;
			note = "GitHub's API limit is used up for now, so this is the page itself.";
		});
		if (read !== undefined) return { text: read, note: "Read through GitHub's API." };
	}
	const { type, text, bytes } = await request(url, { signal });
	if (type === "text/html" || type === "application/xhtml+xml") return { text: visible(text), note };
	if (type === "application/pdf" || (type === "application/octet-stream" && text.startsWith("%PDF-")))
		return pdfText(bytes, pdfChild, signal);
	if (!type?.startsWith("text/") && type !== "application/json")
		throw new WebError("Unsupported page type: only HTML, text, JSON and PDF.");
	return { text };
}

/** `pdfChild`: where pdf-child.mjs is, which only the plugin's facet can tell. */
export async function readPage(
	{ url, offset = 0 }: { url: string; offset?: number },
	pdfChild: string,
	signal?: AbortSignal,
) {
	if (!URL.canParse(url)) throw new WebError("Invalid address: this is not a URL.");
	const { text, note } = await load(new URL(url), pdfChild, signal);
	return { ...part(text, offset), ...(note && { note }) };
}

/** What is given of a long text at once, and where the rest starts. */
export function part(text: string, offset = 0) {
	const end = offset + 12000;
	return { text: text.slice(offset, end), nextOffset: end < text.length ? end : null };
}
