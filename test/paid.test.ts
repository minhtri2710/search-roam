// Fake servers in the format of each service's documentation of 2027-01-01: none of these was tried with a real key.
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import { it, type TestContext } from "node:test";
import type { Paid } from "../contract.ts";
import { crawl, scrape, searchPaid } from "../paid.ts";
import { searchWeb } from "../search.ts";
import { exa, exaLimit, offline, row } from "./offline.ts";

const KEY = "test-key-0123456789";
const json = (value: unknown, status = 200) => ({ type: "application/json", status, data: JSON.stringify(value) });
const headers = (call: { headers?: unknown }) => call.headers as Record<string, string>;
const query = { query: "node release", limit: 2, sites: ["nodejs.org"], notSites: ["x.test"], after: "2026-01-01" };

it("searches Exa with a key, deep only when asked, and tells the cost", async (t) => {
	const answer = json({ requestId: "r", results: [row("Page")], costDollars: { total: 0.012 } });
	const { calls } = offline(t, [answer, answer]);
	assert.deepEqual(await searchPaid("exa", query, KEY), {
		results: [{ title: "Page", url: "https://site.test/", snippet: "Info" }],
		cost: "$0.012",
	});
	await searchPaid("exa", { ...query, deep: true }, KEY);
	assert.equal(calls[0].url, "https://api.exa.ai/search");
	assert.equal(headers(calls[0])["x-api-key"], KEY);
	assert.deepEqual(
		calls.map(({ body }) => JSON.parse(body!).type),
		["auto", "deep"],
	);
});
it("searches Parallel in its format", async (t) => {
	const { calls } = offline(t, [
		json({
			search_id: "s",
			results: [{ url: "https://nodejs.org/", title: null, publish_date: "2026-05-05", excerpts: ["A", "B"] }],
		}),
		json({ search_id: "s", results: [] }),
	]);
	assert.deepEqual((await searchPaid("parallel", query, KEY)).results, [
		{ title: "https://nodejs.org/", url: "https://nodejs.org/", snippet: "A\nB", published: "2026-05-05" },
	]);
	assert.deepEqual((await searchPaid("parallel", query, KEY)).results, []);
	assert.equal(calls[0].url, "https://api.parallel.ai/v1/search");
	assert.equal(headers(calls[0])["x-api-key"], KEY);
	assert.deepEqual(JSON.parse(calls[0].body!), {
		...{ objective: "node release", search_queries: ["node release"], mode: "fast" },
		advanced_settings: {
			max_results: 2,
			source_policy: { include_domains: ["nodejs.org"], exclude_domains: ["x.test"], after_date: "2026-01-01" },
		},
	});
});
it("searches Brave in its format", async (t) => {
	const found = {
		url: "https://nodejs.org/",
		title: "Node",
		description: "Main",
		extra_snippets: ["More"],
		page_age: "2026-05-05T00:00:00",
	};
	const { calls } = offline(t, [
		json({ type: "search", query: {}, web: { results: [found] } }),
		json({ type: "search", query: {} }),
		json({}),
	]);
	assert.deepEqual((await searchPaid("brave", { ...query, before: "2026-06-01" }, KEY)).results, [
		{ title: "Node", url: "https://nodejs.org/", snippet: "Main\nMore", published: "2026-05-05" },
	]);
	assert.deepEqual((await searchPaid("brave", query, KEY)).results, []);
	await assert.rejects(searchPaid("brave", query, KEY), /format is not recognized/);
	const asked = new URL(calls[0].url);
	assert.equal(asked.origin + asked.pathname, "https://api.search.brave.com/res/v1/web/search");
	assert.equal(headers(calls[0])["X-Subscription-Token"], KEY);
	assert.equal(asked.searchParams.get("q"), "node release (site:nodejs.org) -site:x.test");
	assert.equal(asked.searchParams.get("freshness"), "2026-01-01to2026-06-01");
	assert.equal(calls[0].url.includes(KEY), false);
});

const page = (path: string, markdown = "# Text") => ({
	markdown,
	metadata: { title: "T", sourceURL: `https://site.test/${path}`, statusCode: 200, creditsUsed: 1 },
});
it("scrapes one page, with a ceiling on a PDF and nothing left in Firecrawl's cache", async (t) => {
	const { calls } = offline(t, [json({ success: true, data: page("a") }), json({ success: false })]);
	assert.deepEqual(await scrape("https://site.test/a", KEY), {
		pages: [{ url: "https://site.test/a", title: "T", status: 200, text: "# Text" }],
		credits: 1,
	});
	await assert.rejects(scrape("https://site.test/a", KEY), /without the page's text/);
	assert.equal(calls[0].url, "https://api.firecrawl.dev/v2/scrape");
	assert.equal(headers(calls[0]).Authorization, `Bearer ${KEY}`);
	const body = JSON.parse(calls[0].body!);
	assert.equal(body.storeInCache, false);
	assert.deepEqual(body.parsers, [{ type: "pdf", mode: "fast", maxPages: 10 }]);
});
it("sends Firecrawl no address that is not public, nor a site it bills dearly", async (t) => {
	const { calls, addresses, dnsMock } = offline(t);
	const start = (url: string) => crawl({ url, limit: 1, depth: 0 }, KEY);
	for (const url of [
		"http://127.0.0.1/",
		"http://localhost/",
		"http://169.254.169.254/",
		"https://a:b@site.test/",
		"file:///a",
	]) {
		await assert.rejects(scrape(url, KEY), /Blocked address/);
		await assert.rejects(start(url), /Blocked address/);
	}
	for (const url of ["https://x.com/a", "https://www.linkedin.com/in/a"])
		await assert.rejects(scrape(url, KEY), /40 credits/);
	addresses.push("10.0.0.1");
	await assert.rejects(scrape("https://inside.test/", KEY), /Blocked address/);
	await assert.rejects(start("https://inside.test/"), /Blocked address/);
	dnsMock.mock.mockImplementation(async () => assert.fail("ENOTFOUND"));
	await assert.rejects(scrape("https://typo.test/", KEY), /^WebError: Not sent: this address could not be looked up/);
	assert.equal(calls.length, 0);
});
it("crawls within its limits and follows the crawl to its end", async (t) => {
	const { calls } = offline(t, [
		json({ success: true, id: "c-1", url: "https://other.test/c-1" }),
		json({ status: "scraping", data: [page("a")], creditsUsed: 1 }),
		json({ status: "completed", data: [page("a"), page("b")], creditsUsed: 2 }),
	]);
	const args = { url: "https://site.test/docs", limit: 5, depth: 2, include: ["docs/.*"], exclude: ["old/.*"] };
	const answer = await crawl(args, KEY, undefined, 1);
	assert.deepEqual([answer.pages.length, answer.credits, answer.note], [2, 2, undefined]);
	const { scrapeOptions, ...body } = JSON.parse(calls[0].body!);
	assert.deepEqual(body, {
		...{ url: "https://site.test/docs", limit: 5, maxDiscoveryDepth: 2 },
		...{ allowExternalLinks: false, allowSubdomains: false, includePaths: ["docs/.*"], excludePaths: ["old/.*"] },
	});
	assert.equal(scrapeOptions.parsers[0].maxPages, 1);
	assert.deepEqual(
		calls.map(({ method, url }) => `${method} ${url}`),
		["POST https://api.firecrawl.dev/v2/crawl", ...Array(2).fill("GET https://api.firecrawl.dev/v2/crawl/c-1")],
	);
});
const stopped = (calls: { method?: string; url: string }[]) =>
	calls.filter(({ method, url }) => method === "DELETE" && url === "https://api.firecrawl.dev/v2/crawl/c-1").length;
it("stops a crawl at Firecrawl when it is cancelled or loses its answer", async (t) => {
	let after = () => {};
	let status: object = json({ status: "scraping", data: [page("a")], creditsUsed: 1 });
	const { calls } = offline(t, ({ method }) => {
		if (method === "POST") return json({ success: true, id: "c-1" });
		if (method === "DELETE") return json({ status: "cancelled" });
		after();
		return status;
	});
	const args = { url: "https://site.test/", limit: 5, depth: 1 };
	const control = new AbortController();
	after = () => control.abort();
	await assert.rejects(crawl(args, KEY, control.signal, 1), /Cancelled/);
	assert.equal(stopped(calls), 1);

	after = () => {};
	let polls = 0;
	after = () => {
		if (++polls === 2) status = json({}, 500);
	};
	const lost = await crawl(args, KEY, undefined, 1);
	assert.match(lost.note!, /stopped answering/);
	assert.equal(stopped(calls), 2);
});

/** Crawls on a fake clock that starts at 0; `poll` answers each question for the status, `stops` has when a DELETE came. */
async function timed(t: TestContext, poll: (nth: number) => object, { pace = 2000, cancelAt = 0 } = {}) {
	// @types/node does not know AbortSignal.timeout here yet.
	t.mock.timers.enable({ apis: ["setTimeout", "Date", "AbortSignal.timeout"] as never });
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.reset();
		syncBuiltinESMExports();
	});
	const stops: number[] = [];
	let polls = 0;
	offline(t, ({ method }) => {
		if (method === "POST") return json({ success: true, id: "c-1" });
		if (method === "GET") return { ...json({}), ...poll(++polls) };
		stops.push(Date.now());
		return json({ status: "cancelled" });
	});
	const control = new AbortController();
	if (cancelAt) setTimeout(() => control.abort(), cancelAt);
	let ended = false;
	const run = crawl({ url: "https://site.test/", limit: 5, depth: 1 }, KEY, control.signal, pace);
	const result = run.then(
		(answer) => ({ answer, error: "" }),
		(error) => ({ answer: undefined, error: String(error) }),
	);
	result.then(() => {
		ended = true;
	});
	for (let second = 0; !ended && second < 300; second++) {
		for (let turn = 0; turn < 10; turn++) await new Promise((done) => setImmediate(done));
		t.mock.timers.tick(1000);
	}
	assert.ok(ended, "the crawl never ended");
	return { ...(await result), stops };
}
const read = (...paths: string[]) =>
	json({ status: "scraping", data: paths.map((path) => page(path)), creditsUsed: paths.length });

it("stops a crawl at its time limit while a slow answer is still on its way, and keeps the pages read", async (t) => {
	// Asked at 2, 4, 31, 58, 85 and 112 s: the last answer would come at 137 s.
	const { answer, stops } = await timed(t, (nth) => (nth === 1 ? read("a") : { ...read("a", "b"), after: 25_000 }));
	assert.deepEqual(stops, [120_000]);
	assert.equal(answer?.pages.length, 2);
	assert.equal(answer?.credits, 2);
	assert.match(answer?.note ?? "", /limit of 120 s/);
});
it("stops a crawl at its time limit between two questions", async (t) => {
	const { answer, stops } = await timed(t, () => read("a"), { pace: 7000 });
	assert.deepEqual(stops, [120_000]);
	assert.equal(answer?.pages.length, 1);
	assert.match(answer?.note ?? "", /limit of 120 s/);
});
it("says that no page was read when the time limit cuts the answer off", async (t) => {
	const { error, stops } = await timed(t, () => ({ ...read(), after: 25_000 }));
	assert.deepEqual(stops, [120_000]);
	assert.match(error, /read no page within 120 s/);
});
it("tells a cancel during a slow answer from the time limit", async (t) => {
	const { error, stops } = await timed(t, (nth) => (nth === 1 ? read("a") : { ...read("a"), after: 25_000 }), {
		cancelAt: 119_000,
	});
	assert.deepEqual(stops, [119_000]);
	assert.equal(error, "WebError: Cancelled.");
});

it("follows a crawl past states it doesn't know and two lost answers, and says when pages are missing", async (t) => {
	const { calls } = offline(t, [
		json({ success: true, id: "c-1" }),
		json({ status: "scraping", data: [page("a")], creditsUsed: 20 }),
		json({ success: false }),
		json({}, 429),
		json({}, 500),
		json({
			status: "completed",
			data: [{ markdown: "B", metadata: null }],
			creditsUsed: 20,
			next: "https://other.test/next",
		}),
	]);
	const answer = await crawl({ url: "https://site.test/", limit: 20, depth: 1 }, KEY, undefined, 1);
	assert.match(answer.note!, /these are the first/);
	assert.equal(stopped(calls), 0);
	assert.equal(
		calls.some(({ url }) => url.includes("other.test")),
		false,
	);
});
it("names a service's refusals without its words or the key", async (t) => {
	const statuses = [401, 402, 403, 429, 400, 500];
	offline(
		t,
		statuses.map((status) => json({ error: `outside-words ${KEY}` }, status)),
	);
	for (const status of statuses)
		await assert.rejects(searchPaid("brave", query, KEY), (error: Error) => {
			assert.match(error.message, /^Brave /);
			assert.doesNotMatch(error.message, /outside-words|test-key/);
			assert.equal(error.name, status === 400 ? "WebError" : "ServiceError");
			return true;
		});
});

type Answer = Awaited<ReturnType<typeof searchPaid>> | { problem: string; broken: boolean };
function search(on: Paid[], answers: Partial<Record<Paid, Answer>> = {}, more = {}) {
	const asked: string[] = [];
	const call = async (service: "exa" | "parallel" | "brave") => {
		asked.push(service);
		return answers[service] ?? assert.fail(`${service} was asked`);
	};
	return { asked, run: () => searchWeb({ query: "q", limit: 2, ...more }, (service) => on.includes(service), call) };
}
const paidRow = { results: [{ title: "P", url: "https://p.test/", snippet: "" }] };
it("falls back in order only when the service before is used up or down, and names who answered", async (t) => {
	const replies = [exaLimit, { status: 503 }, exaLimit];
	offline(t, replies);
	const one = search(["parallel", "brave"], { parallel: paidRow });
	const first = await one.run();
	assert.equal(first.service, "Parallel, billed to the saved key");
	assert.match(first.notes![0], /Exa rate limit/);
	assert.deepEqual(one.asked, ["parallel"]);
	const two = search(["parallel", "brave"], {
		parallel: { problem: "Parallel is out of credit.", broken: true },
		brave: paidRow,
	});
	const second = await two.run();
	assert.equal(second.service, "Brave, billed to the saved key");
	assert.equal(second.notes!.length, 2);
	assert.deepEqual(two.asked, ["parallel", "brave"]);
	const dated = await search(["parallel"], { parallel: paidRow }, { before: "2026-01-01" }).run();
	assert.match(dated.notes![1], /before was left out/);
});
it("does not fall back for an empty answer, a wrong request or a cancel, nor to what is off", async (t) => {
	offline(t, [exa(), { status: 400 }, exaLimit]);
	const all = search(["parallel", "brave"]);
	assert.deepEqual(await all.run(), { service: "Exa, without a key", results: [] });
	await assert.rejects(all.run(), /did not accept this request/);
	assert.deepEqual(all.asked, []);
	const none = search([]);
	await assert.rejects(none.run(), /Exa rate limit.*Parallel and Brave could answer instead once a person/);
	assert.deepEqual(none.asked, []);
});
it("uses the Exa key only while it is on, and deep only with it", async (t) => {
	const { calls } = offline(t, [exa([row("Free")]), exa([row("Free")])]);
	const off = search([], {}, { deep: true });
	await assert.rejects(off.run(), /deep needs an Exa key that is turned on/);
	assert.equal(
		(await search(["exa"], { exa: { ...paidRow, cost: "$0.007" } }).run()).service,
		"Exa, billed to the saved key",
	);
	assert.equal(calls.length, 0);
	const missing = { problem: "No Exa key is saved.", broken: true };
	const without = await search(["exa"], { exa: missing }).run();
	assert.equal(without.service, "Exa, without a key");
	assert.match(without.notes![0], /No Exa key/);
	await assert.rejects(search(["exa"], { exa: missing }, { deep: true }).run(), /No Exa key/);
	assert.equal(calls.length, 1);
});
