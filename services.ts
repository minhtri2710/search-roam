// The services that need no key, and how every service is asked. Each address is fixed here or in paid.ts.
import type { Found, Query } from "./contract.ts";
import { type Ask, request, WebError } from "./network.ts";

/** A service that is out of allowance or really failed: the only failure another service may answer for. */
export class ServiceError extends WebError {
	override name = "ServiceError";
}

/** Asks `service`: answers a 200, or a status in `also`; every other outcome told in the plugin's words alone. */
export async function askService(service: string, url: string, ask: Ask, also: readonly number[] = []) {
	const answer = await request(new URL(url), { ...ask, anyStatus: true }).catch((error) => {
		if (ask.signal?.aborted) throw new WebError("Cancelled.");
		throw new ServiceError(
			`${service} gave no answer: ${error instanceof WebError ? error.message : "no connection."}`,
		);
	});
	const { status } = answer;
	if (status === 200 || also.includes(status)) return answer;
	if (status === 429)
		throw new ServiceError(`${service} rate limit: no more requests for now. Don't retry right away.`);
	if (status === 402) throw new ServiceError(`${service} is out of credit.`, status);
	if (status === 401 || status === 403)
		throw new ServiceError(`${service} refused the key or the request: HTTP ${status}.`);
	if (status === 400 || status === 422) throw new WebError(`${service} did not accept this request: HTTP ${status}.`);
	throw new ServiceError(`${service} failed: HTTP ${status}.`, status);
}

const unreadable = (service: string) =>
	new ServiceError(`${service} answered, but its format is not recognized or no result could be used.`);

export function json(service: string, text: string) {
	try {
		const value = JSON.parse(text);
		if (typeof value === "object" && value !== null) return value;
	} catch {}
	throw unreadable(service);
}

/** Calls `tool` of an MCP server over HTTP; answers the result's texts. */
async function mcp(service: string, url: string, tool: string, args: object, ask: Ask): Promise<string[]> {
	const body = JSON.stringify({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: tool, arguments: args },
	});
	const { text } = await askService(service, url, { ...ask, body });
	const answer = json(service, /^data: ([^\r\n]+)/m.exec(text)?.[1] ?? text);
	const result = answer.result;
	const texts: string[] = Array.isArray(result?.content)
		? result.content
				.map((item: { text?: unknown } | null) => item?.text)
				.filter((one: unknown) => typeof one === "string")
		: [];
	// Exa reports its free limit with HTTP 200 and this mark.
	if (result?._meta?.["ai.exa/rateLimited"] === true)
		throw new ServiceError(`${service} rate limit: the free allowance is used up for now. Don't retry right away.`);
	if (answer.error || result?.isError) {
		if (/Repository not found/.test(texts[0] ?? ""))
			throw new WebError(`${service} doesn't know this repository: it is not public, or nobody had it indexed yet.`);
		if (/\b4(00|22)\b/.test(texts[0] ?? "")) throw new WebError(`${service} did not accept this request.`);
		throw new ServiceError(`${service} reported an error.`);
	}
	if (!Array.isArray(result?.content)) throw unreadable(service);
	return texts;
}

const word = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** One result of any service, or nothing when its address can't be used. */
export function found(url: unknown, title: unknown, parts: unknown, published: unknown, max = 600): Found[] {
	if (typeof url !== "string" || !URL.canParse(url)) return [];
	const { protocol, username, password, href } = new URL(url);
	if (!/^https?:$/.test(protocol) || username || password || href.length > 2048) return [];
	const snippet = (Array.isArray(parts) ? parts : [parts]).filter((part) => typeof part === "string").join("\n");
	const day = word(published, 10);
	return [{ title: word(title, 250) || href, url: href, snippet: word(snippet, max), ...(day && { published: day }) }];
}

/** A service's results as read: an empty list is an answer, a list of which nothing can be used is none. */
export function usable(
	service: string,
	items: unknown,
	read: (item: Record<string, unknown>) => Found[],
	limit: number,
) {
	if (!Array.isArray(items)) throw unreadable(service);
	const results = items.flatMap((item) => (typeof item === "object" && item !== null ? read(item) : []));
	if (items.length && !results.length) throw unreadable(service);
	return results.slice(0, limit);
}

export function exaResults(
	service: string,
	answer: { results?: unknown; requestId?: unknown; error?: unknown },
	limit: number,
	max?: number,
) {
	// Exa leaves the list out when it found nothing.
	const items = answer.results ?? (typeof answer.requestId === "string" && !answer.error ? [] : undefined);
	return usable(service, items, (one) => found(one.url, one.title, one.highlights, one.publishedDate, max), limit);
}

export const exaFilters = ({ sites, notSites, after, before }: Query) => ({
	...(sites?.length && { includeDomains: sites }),
	...(notSites?.length && { excludeDomains: notSites }),
	...(after && { startPublishedDate: after }),
	...(before && { endPublishedDate: before }),
});

/** A day that exists: 2026-02-31 reads as March the 3rd. */
const isDay = (day: string) =>
	/^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
const SITE = /^(?!-)[a-z\d-]+(\.[a-z\d-]+)+$/i;
export function checkQuery({ query, sites = [], notSites = [], after, before }: Query) {
	if (!query.trim() || query.length > 500) throw new WebError("Invalid query: 1 to 500 characters.");
	if (sites.length + notSites.length > 10 || ![...sites, ...notSites].every((site) => SITE.test(site)))
		throw new WebError("Invalid sites: at most 10 host names such as example.com.");
	for (const day of [after, before])
		if (day !== undefined && !isDay(day))
			throw new WebError("Invalid day: after and before are written as 2026-01-31.");
}

async function askExa(query: Query, more: object, max: number, signal?: AbortSignal) {
	const args = {
		...{ query: query.query, numResults: query.limit, type: "auto" },
		...{ enableHighlights: true, highlightsMaxCharacters: max, ...exaFilters(query), ...more },
	};
	const url = "https://mcp.exa.ai/mcp?tools=web_search_advanced_exa";
	const texts = await mcp("Exa", url, "web_search_advanced_exa", args, { signal });
	// Notes may stand beside the results, which are the one text that is JSON.
	const answer = texts.find((text) => text.trimStart().startsWith("{"));
	if (answer === undefined) throw unreadable("Exa");
	return exaResults("Exa", json("Exa", answer), query.limit, max);
}

export async function searchExa(query: Query, signal?: AbortSignal) {
	checkQuery(query);
	return askExa(query, {}, 600, signal);
}

export async function searchCode(query: string, limit: number, signal?: AbortSignal) {
	const all = { query, limit };
	checkQuery(all);
	const objective = "Code examples and API references from source repositories and official documentation";
	return askExa(all, { objective }, 3000, signal);
}

const TEXT_MAX = 20_000;
const cut = (text: string) => ({ text: text.slice(0, TEXT_MAX), ...(text.length > TEXT_MAX && { cut: true }) });

/** What Context7 has on a library: the best match for its name, or the one whose id is given. */
export async function readDocs({ library, topic }: { library: string; topic: string }, signal?: AbortSignal) {
	if (!library.trim() || library.length > 200 || !topic.trim() || topic.length > 500)
		throw new WebError("Invalid request: library takes 1 to 200 characters, topic 1 to 500.");
	// Leaves the question out of what Context7 keeps.
	const ask = { signal, headers: { "X-Context7-Benchmark": "skip" } };
	const get = (path: string, params: Record<string, string>, also?: number[]) =>
		askService("Context7", `https://context7.com/api/v2/${path}?${new URLSearchParams(params)}`, ask, also);
	let id = library.trim();
	let others: string[] = [];
	if (!id.startsWith("/")) {
		const { status, text } = await get("libs/search", { libraryName: id, query: topic }, [404]);
		const rows = status === 404 ? [] : json("Context7", text).results;
		if (!Array.isArray(rows)) throw unreadable("Context7");
		const ids: string[] = rows.map((row) => row?.id).filter((one) => typeof one === "string");
		if (!ids.length) throw new WebError("Context7 knows no library of this name.");
		[id, ...others] = ids;
	}
	const { status, text } = await get("context", { libraryId: id, query: topic, type: "txt" }, [404]);
	if (status === 404) throw new WebError("Context7 has no documentation under this library id.");
	return { service: "Context7", library: id, others: others.slice(0, 4), ...cut(text) };
}

/** DeepWiki's answer to a question about a public GitHub repository. */
export async function askRepo({ repo, question }: { repo: string; question: string }, signal?: AbortSignal) {
	if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)) throw new WebError("Invalid repo: write it as owner/name.");
	if (!question.trim() || question.length > 1000) throw new WebError("Invalid question: 1 to 1000 characters.");
	const args = { repoName: repo, question };
	const texts = await mcp("DeepWiki", "https://mcp.deepwiki.com/mcp", "ask_wiki_question", args, {
		signal,
		seconds: 90,
	});
	if (!texts.length) throw unreadable("DeepWiki");
	return { service: "DeepWiki", repo, ...cut(texts.join("\n")) };
}
