// The requests made with a person's own key. Server code only: the key is an argument here and goes into one header.
import { setTimeout as sleep } from "node:timers/promises";
import type { Crawl, Found, Page, Query, Scraped, Service } from "./contract.ts";
import { checkPublic, WebError } from "./network.ts";
import { askService, checkQuery, exaFilters, exaResults, found, json, ServiceError, usable } from "./services.ts";

type Searched = { results: Found[]; cost?: string };
type Search = (query: Query, key: string, signal?: AbortSignal) => Promise<Searched>;

const exa: Search = async (query, key, signal) => {
	const body = JSON.stringify({
		...{ query: query.query, type: query.deep ? "deep" : "auto", numResults: query.limit },
		...{ contents: { highlights: { maxCharacters: 600 } }, ...exaFilters(query) },
	});
	const ask = { signal, body, headers: { "x-api-key": key }, seconds: query.deep ? 60 : 15 };
	const answer = json("Exa", (await askService("Exa", "https://api.exa.ai/search", ask)).text);
	const total = answer.costDollars?.total;
	return {
		results: exaResults("Exa", answer, query.limit),
		...(typeof total === "number" && { cost: `$${total}` }),
	};
};

const parallel: Search = async ({ query, limit, sites, notSites, after }, key, signal) => {
	const policy = {
		...(sites?.length && { include_domains: sites }),
		...(notSites?.length && { exclude_domains: notSites }),
		...(after && { after_date: after }),
	};
	const body = JSON.stringify({
		...{ objective: query, search_queries: [query], mode: "fast" },
		advanced_settings: { max_results: limit, ...(Object.keys(policy).length && { source_policy: policy }) },
	});
	const ask = { signal, body, headers: { "x-api-key": key } };
	const { results } = json("Parallel", (await askService("Parallel", "https://api.parallel.ai/v1/search", ask)).text);
	return {
		results: usable("Parallel", results, (one) => found(one.url, one.title, one.excerpts, one.publish_date), limit),
	};
};

const brave: Search = async ({ query, limit, sites = [], notSites = [], after, before }, key, signal) => {
	const today = new Date().toISOString().slice(0, 10);
	const only = sites.map((site) => `site:${site}`).join(" OR ");
	const params = new URLSearchParams({
		q: [query, only && `(${only})`, ...notSites.map((site) => `-site:${site}`)].filter(Boolean).join(" "),
		count: String(limit),
		...{ text_decorations: "false", result_filter: "web" },
		...((after || before) && { freshness: `${after ?? "1970-01-01"}to${before ?? today}` }),
	});
	const ask = { signal, headers: { "X-Subscription-Token": key, Accept: "application/json" } };
	const url = `https://api.search.brave.com/res/v1/web/search?${params}`;
	const answer = json("Brave", (await askService("Brave", url, ask)).text);
	// Brave leaves the web part out when it found nothing.
	const items = answer.web == null && typeof answer.type === "string" ? [] : answer.web?.results;
	return {
		results: usable(
			"Brave",
			items,
			(one) => found(one.url, one.title, [one.description, one.extra_snippets].flat(), one.page_age),
			limit,
		),
	};
};

const SEARCHES = { exa, parallel, brave };
export async function searchPaid(service: keyof typeof SEARCHES, query: Query, key: string, signal?: AbortSignal) {
	checkQuery(query);
	return SEARCHES[service](query, key, signal);
}

const FIRECRAWL = "https://api.firecrawl.dev/v2";
/** Sites that Firecrawl answers for through others, at up to 40 credits a page. */
const DEAR = /(^|\.)(linkedin\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com)\.?$/i;

async function target(url: string, signal?: AbortSignal) {
	if (!URL.canParse(url)) throw new WebError("Invalid URL.");
	const to = new URL(url);
	const late = AbortSignal.timeout(15000);
	await checkPublic(to, signal ? AbortSignal.any([signal, late]) : late).catch((error) => {
		if (error instanceof WebError) throw error;
		throw new WebError(signal?.aborted ? "Cancelled." : "Not sent: this address could not be looked up.");
	});
	if (DEAR.test(to.hostname))
		throw new WebError("Not sent: Firecrawl bills this site at up to 40 credits a page, so it is left out here.");
	return to.href;
}

const options = (pdfPages: number) => ({
	...{ formats: ["markdown"], onlyMainContent: true, storeInCache: false },
	parsers: [{ type: "pdf", mode: "fast", maxPages: pdfPages }],
});
const TEXT_MAX = 200_000;
type Read = {
	markdown?: unknown;
	metadata?: { title?: unknown; sourceURL?: unknown; statusCode?: unknown; creditsUsed?: unknown } | null;
};
function page({ markdown, metadata }: Read, url: string): Page {
	const { title, sourceURL, statusCode } = metadata ?? {};
	return {
		url: typeof sourceURL === "string" ? sourceURL.slice(0, 2048) : url,
		title: typeof title === "string" ? title.slice(0, 250) : "",
		status: Number.isInteger(statusCode) ? (statusCode as number) : null,
		text: typeof markdown === "string" ? markdown.slice(0, TEXT_MAX) : "",
	};
}
const credits = (value: unknown) => (Number.isInteger(value) ? (value as number) : null);
const sign = (key: string) => ({ Authorization: `Bearer ${key}` });

export async function scrape(url: string, key: string, signal?: AbortSignal): Promise<Scraped> {
	const to = await target(url, signal);
	const body = JSON.stringify({ url: to, ...options(10), timeout: 45000 });
	const ask = { signal, body, headers: sign(key), seconds: 60, megabytes: 10 };
	const { success, data } = json("Firecrawl", (await askService("Firecrawl", `${FIRECRAWL}/scrape`, ask)).text);
	if (success !== true || typeof data?.markdown !== "string")
		throw new ServiceError("Firecrawl answered, but without the page's text.");
	return { pages: [page(data, to)], credits: credits(data.metadata?.creditsUsed) };
}

export const CRAWL_SECONDS = 120;
const LOST_MAX = 3;
/** Crawls a site; whatever ends it early (the time limit, a cancel, a failure) cancels it at Firecrawl too. */
export async function crawl(
	{ url, limit, depth, include, exclude }: Crawl,
	key: string,
	signal?: AbortSignal,
	pace = 2000,
): Promise<Scraped> {
	const to = await target(url, signal);
	const headers = sign(key);
	const body = JSON.stringify({
		...{ url: to, limit, maxDiscoveryDepth: depth, allowExternalLinks: false, allowSubdomains: false },
		...(include?.length && { includePaths: include }),
		...(exclude?.length && { excludePaths: exclude }),
		scrapeOptions: options(1),
	});
	// Not cancelled midway: without its id a crawl that started could not be stopped.
	const started = json("Firecrawl", (await askService("Firecrawl", `${FIRECRAWL}/crawl`, { body, headers })).text);
	const { id } = started;
	if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id))
		throw new ServiceError(
			"Firecrawl answered, but without the crawl's id, so it can't be followed or stopped here.",
		);
	const at = `${FIRECRAWL}/crawl/${id}`;
	const end = AbortSignal.timeout(CRAWL_SECONDS * 1000);
	/** Cuts a pause or a question off at the time limit or a cancel; the DELETE goes without it. */
	const until = signal ? AbortSignal.any([signal, end]) : end;
	let now: { status?: unknown; data?: unknown; creditsUsed?: unknown; next?: unknown } = {};
	/** The last pages an answer held, and the credits it named: they are paid for, whatever comes after. */
	let data: Read[] = [];
	let cost: number | null = null;
	let over = false;
	let lost = 0;
	try {
		while (!over && !end.aborted) {
			await sleep(pace, undefined, { signal: until }).catch(() => {});
			if (signal?.aborted) throw new WebError("Cancelled.");
			if (end.aborted) break;
			const ask = { signal: until, headers, seconds: 30, megabytes: 12 };
			try {
				now = json("Firecrawl", (await askService("Firecrawl", at, ask)).text);
			} catch (error) {
				// The crawl goes on at Firecrawl, and what it read is paid for: one answer lost is no end.
				if (signal?.aborted) throw error;
				if (end.aborted) break;
				if (++lost < LOST_MAX) continue;
				if (!data.length) throw error;
				break;
			}
			lost = 0;
			if (Array.isArray(now.data) && now.data.length)
				data = now.data.filter((one) => typeof one === "object" && one !== null);
			cost = credits(now.creditsUsed) ?? cost;
			over = ["completed", "failed", "cancelled"].includes(String(now.status));
		}
	} finally {
		if (!over) await askService("Firecrawl", at, { headers, method: "DELETE" }, [404]).catch(() => {});
	}
	if (!over && !data.length)
		throw new ServiceError(`Firecrawl read no page within ${CRAWL_SECONDS} s, so the crawl was stopped.`);
	if (now.status !== "completed" && !data.length) throw new ServiceError("Firecrawl could not finish this crawl.");
	const note =
		lost >= LOST_MAX
			? "Firecrawl stopped answering, so the crawl was cancelled: these are the pages read until then."
			: !over
				? `Stopped at the limit of ${CRAWL_SECONDS} s: these are the pages read until then.`
				: now.status !== "completed"
					? "The crawl ended early: these are the pages read until then."
					: now.next
						? "Firecrawl read more pages than it sent at once: these are the first."
						: undefined;
	return {
		pages: data.slice(0, limit).map((one) => page(one, to)),
		credits: cost,
		...(note && { note }),
	};
}

export const KEY_NAMES: Record<Service, string> = {
	exa: "Exa",
	parallel: "Parallel",
	brave: "Brave",
	firecrawl: "Firecrawl",
};
