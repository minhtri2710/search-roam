import { Parser } from "htmlparser2";
import { request, WebError } from "./network.ts";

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
export async function readPage({ url, offset = 0 }: { url: string; offset?: number }, signal?: AbortSignal) {
	if (!URL.canParse(url)) throw new WebError("Invalid URL.");
	const { type, text } = await request(new URL(url), signal);
	const html = type === "text/html" || type === "application/xhtml+xml";
	if (!html && !type?.startsWith("text/") && type !== "application/json")
		throw new WebError("Unsupported page type: only HTML, text and JSON.");
	const source = html ? visible(text) : text;
	const end = offset + 12000;
	return { text: source.slice(offset, end), nextOffset: end < source.length ? end : null };
}

const RATE_LIMIT = "Exa rate limit: the free allowance is used up for now. Don't retry right away.";
const UNREADABLE = "Exa answered, but its format is not recognized or no result could be used.";

async function askExa(body: string, signal?: AbortSignal) {
	const { text } = await request(new URL("https://mcp.exa.ai/mcp"), signal, body).catch((error) => {
		if (!(error instanceof WebError) || !error.status) throw error;
		throw new WebError(error.status === 429 ? RATE_LIMIT : `Exa failed: HTTP ${error.status}.`);
	});
	try {
		return JSON.parse(/^data: ([^\r\n]+)/m.exec(text)?.[1] ?? text);
	} catch {
		throw new WebError(UNREADABLE);
	}
}

export async function search({ query, limit = 5 }: { query: string; limit?: number }, signal?: AbortSignal) {
	if (!query.trim() || query.length > 500) throw new WebError("Invalid query: 1 to 500 characters.");
	const body = JSON.stringify({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: "web_search_exa", arguments: { query, numResults: limit } },
	});
	const answer = await askExa(body, signal);
	const result = answer?.result;
	// Exa reports its free limit with HTTP 200 and this mark.
	if (result?._meta?.["ai.exa/rateLimited"] === true) throw new WebError(RATE_LIMIT);
	if (answer?.error || result?.isError) throw new WebError("Exa reported an error for this search.");
	if (!Array.isArray(result?.content)) throw new WebError(UNREADABLE);
	const results = [];
	let none = false;
	for (const item of result.content) {
		if (typeof item?.text !== "string") continue;
		// Exa may put notes before the first result.
		const text = item.text.replace(/^Note: [\s\S]*?\n(?=Title: |No search results found)/, "");
		if (text.startsWith("No search results found")) none = true;
		for (const block of text.split("\n---\n")) {
			const match = /^Title: (.+)\nURL: (https?:\/\/\S+)/.exec(block.trim());
			if (!match || !URL.canParse(match[2])) continue;
			const url = new URL(match[2]);
			if (url.username || url.password || url.href.length > 2048) continue;
			const snippet = block.split("\nHighlights:\n")[1] ?? block.slice(block.indexOf(match[2]) + match[2].length);
			results.push({ title: match[1].slice(0, 250), url: url.href, snippet: snippet.trim().slice(0, 600) });
			if (results.length === limit) return results;
		}
	}
	if (!results.length && !none) throw new WebError(UNREADABLE);
	return results;
}
