import { Parser } from "htmlparser2";
import { request } from "./network.ts";

function visible(html: string) {
	const parts: string[] = [];
	let hidden = 0;
	let depth = 0;
	const skip = new Set(["style", "script", "template", "noscript", "head", "svg"]);
	const blocks = new Set(["p", "div", "br", "li", "tr", "td", "h1", "h2", "h3", "h4", "section", "article"]);
	new Parser({
		onopentagname(name) {
			if (++depth > 256) throw Error("HTML nesting limit");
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
	const { type, text } = await request(new URL(url), signal);
	const html = type === "text/html" || type === "application/xhtml+xml";
	if (!html && !type?.startsWith("text/") && type !== "application/json") throw Error("Unsupported page");
	const source = html ? visible(text) : text;
	const end = offset + 12000;
	return { text: source.slice(offset, end), nextOffset: end < source.length ? end : null };
}

export async function search({ query, limit = 5 }: { query: string; limit?: number }, signal?: AbortSignal) {
	if (!query.trim() || query.length > 500) throw Error("Invalid query");
	const body = JSON.stringify({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: "web_search_exa", arguments: { query, numResults: limit } },
	});
	const { text } = await request(new URL("https://mcp.exa.ai/mcp"), signal, body);
	const { result } = JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text);
	if (result?.isError || !Array.isArray(result?.content)) throw Error("Search failed");
	const results = [];
	for (const item of result.content) {
		if (typeof item.text !== "string") continue;
		for (const block of item.text.split("\n---\n")) {
			const match = /^Title: (.+)\nURL: (https?:\/\/\S+)/.exec(block.trim());
			if (!match || !URL.canParse(match[2])) continue;
			const url = new URL(match[2]);
			if (url.username || url.password || url.href.length > 2048) continue;
			const snippet = block.split("\nHighlights:\n")[1] ?? block.slice(block.indexOf(match[2]) + match[2].length);
			results.push({ title: match[1].slice(0, 250), url: url.href, snippet: snippet.trim().slice(0, 600) });
			if (results.length === limit) return results;
		}
	}
	return results;
}
