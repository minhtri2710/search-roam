// The shapes are the services' own: seen live on 2027-01-01 (Exa, Context7, DeepWiki), or from GitHub's documentation.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { pdfText } from "../pdf.ts";
import { askRepo, readDocs, searchCode, searchExa } from "../services.ts";
import { exa, mcp, offline, readPage, row } from "./offline.ts";
import { pdfOf } from "./pdf.ts";

const argsOf = (body?: string) => JSON.parse(body ?? "{}").params.arguments;
const json = (value: unknown, more = {}) => ({ type: "application/json", data: JSON.stringify(value), ...more });

it("passes the filters on and refuses wrong ones before a request", async (t) => {
	const { calls } = offline(t, [exa([row("Page")])]);
	const query = {
		query: "q",
		limit: 3,
		sites: ["nodejs.org"],
		notSites: ["x.test"],
		after: "2026-01-01",
		before: "2026-02-01",
	};
	await searchExa(query);
	for (const day of ["2026-02-31", "yesterday"])
		await assert.rejects(searchExa({ ...query, after: day }), /Invalid day/);
	await assert.rejects(searchExa({ ...query, sites: ["https://a.test/x"] }), /Invalid sites/);
	assert.equal(calls.length, 1);
	assert.deepEqual(argsOf(calls[0].body), {
		...{ query: "q", numResults: 3, type: "auto", enableHighlights: true, highlightsMaxCharacters: 600 },
		...{ includeDomains: ["nodejs.org"], excludeDomains: ["x.test"] },
		...{ startPublishedDate: "2026-01-01", endPublishedDate: "2026-02-01" },
	});
});
it("finds code with long excerpts and says what it is after", async (t) => {
	const { calls } = offline(t, [exa([row("src/Parser.ts", undefined, ["x".repeat(5000)])])]);
	const [found] = await searchCode("Parser onopentag", 2);
	assert.equal(found.snippet.length, 3000);
	assert.match(argsOf(calls[0].body).objective, /Code examples/);
	await assert.rejects(searchCode(" ", 2), /Invalid query/);
});
it("looks a library up by its name, then reads its documentation on the topic", async (t) => {
	const { calls } = offline(t, [
		json({ results: [{ id: "/fb55/htmlparser2" }, { id: "/fb55/domhandler" }] }),
		{ type: "text/plain", data: "### Handler Events" },
		{ type: "text/plain", data: "y".repeat(20001) },
	]);
	assert.deepEqual(await readDocs({ library: "htmlparser2", topic: "events" }), {
		...{
			service: "Context7",
			library: "/fb55/htmlparser2",
			others: ["/fb55/domhandler"],
			text: "### Handler Events",
		},
	});
	const byId = await readDocs({ library: "/fb55/domhandler", topic: "a b" });
	assert.equal(byId.text.length, 20000);
	assert.equal("cut" in byId, true);
	assert.deepEqual(
		calls.map(({ url }) => url),
		[
			"https://context7.com/api/v2/libs/search?libraryName=htmlparser2&query=events",
			"https://context7.com/api/v2/context?libraryId=%2Ffb55%2Fhtmlparser2&query=events&type=txt",
			"https://context7.com/api/v2/context?libraryId=%2Ffb55%2Fdomhandler&query=a+b&type=txt",
		],
	);
	for (const { headers } of calls) {
		assert.equal((headers as Record<string, string>)["X-Context7-Benchmark"], "skip");
		assert.doesNotMatch(JSON.stringify(headers), /authorization/i);
	}
});
it("names an unknown library and Context7's limit", async (t) => {
	offline(t, [
		json({ error: "no_libraries_found" }, { status: 404 }),
		json({}, { status: 429 }),
		json({}, { status: 404 }),
	]);
	await assert.rejects(readDocs({ library: "nope", topic: "a" }), /knows no library/);
	await assert.rejects(readDocs({ library: "react", topic: "a" }), /Context7 rate limit/);
	await assert.rejects(readDocs({ library: "/a/b", topic: "a" }), /no documentation under this library id/);
});
it("asks DeepWiki about a repository and names one it doesn't know", async (t) => {
	const { calls } = offline(t, [
		mcp("The Parser takes callbacks.", { isError: false }),
		mcp("Error processing question: Repository not found. Requested repos: a/b", { isError: true }),
	]);
	const asked = { repo: "fb55/htmlparser2", question: "Which callbacks?" };
	assert.equal((await askRepo(asked)).text, "The Parser takes callbacks.");
	assert.equal(calls[0].url, "https://mcp.deepwiki.com/mcp");
	assert.deepEqual(argsOf(calls[0].body), { repoName: asked.repo, question: asked.question });
	await assert.rejects(askRepo(asked), /doesn't know this repository/);
	await assert.rejects(askRepo({ repo: "https://github.com/a/b", question: "?" }), /owner\/name/);
	assert.equal(calls.length, 2);
});

const base64 = (text: string | Buffer) => ({ encoding: "base64", content: Buffer.from(text).toString("base64") });
it("reads GitHub's pages through its API, without a sign-in", async (t) => {
	const api: Record<string, unknown> = {
		"/repos/a/b": { description: "A parser", default_branch: "main" },
		"/repos/a/b/readme": base64("# Readme"),
		"/repos/a/b/contents/src?ref=main": [
			{ type: "dir", name: "lib" },
			{ type: "file", name: "x.ts" },
		],
		"/repos/a/b/contents/src/my%20x.ts?ref=v1": base64("export {}"),
		"/repos/a/b/contents/logo.png?ref=main": base64(Buffer.from([1, 0, 2])),
		"/repos/a/b/commits/abc123": {
			commit: { message: "fix: it" },
			files: [{ status: "modified", filename: "x.ts", additions: 1, deletions: 2, patch: "@@ -1 +1 @@" }],
		},
	};
	const { calls } = offline(t, ({ path }) => json(api[String(path)]));
	const read = async (path: string) => (await readPage({ url: `https://github.com/${path}` })).text;
	assert.equal(await read("a/b"), "a/b (branch main)\nA parser\n\n# Readme");
	assert.equal(await read("a/b/tree/main/src"), "[folder] lib\n[file] x.ts");
	assert.equal(await read("a/b/blob/v1/src/my%20x.ts"), "export {}");
	assert.match(await read("a/b/commit/abc123"), /^fix: it\n\nmodified x\.ts \+1 -2\n@@/);
	await assert.rejects(read("a/b/blob/main/logo.png"), /not text/);
	for (const { url, headers } of calls) {
		assert.match(url, /^https:\/\/api\.github\.com\/repos\/a\/b/);
		assert.doesNotMatch(JSON.stringify(headers), /authorization|token/i);
	}
});
it("names GitHub's limit and what is not public, and follows a renamed repository only within its API", async (t) => {
	const usedUp = json({ message: "outside" }, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
	const { calls } = offline(t, [
		usedUp,
		usedUp,
		"<p>The page</p>",
		json({}, { status: 404 }),
		{ status: 404 },
		json({}, { status: 301, headers: { location: "https://api.github.com/repositories/1" } }),
		json({ description: "New", default_branch: "main" }),
		json(base64("moved")),
		json({}, { status: 301, headers: { location: "https://other.test/repos" } }),
	]);
	const read = () => readPage({ url: "https://github.com/a/b" });
	await assert.rejects(readPage({ url: "https://github.com/a/b/blob/main/c" }), /GitHub rate limit/);
	const page = await read();
	assert.equal(page.text, "The page");
	assert.match(page.note ?? "", /limit is used up/);
	await assert.rejects(read(), /HTTP error 404/);
	assert.match((await read()).text, /New\n\nmoved/);
	await assert.rejects(read(), /GitHub failed: HTTP 301/);
	assert.equal(
		calls.some(({ url }) => url.includes("other.test")),
		false,
	);
});
it("reads any other page of GitHub as it is", async (t) => {
	const pages = ["a/b/issues/1", "topics/javascript", "advisories/GHSA-1", "orgs/nodejs"].map(
		(path) => `https://github.com/${path}`,
	);
	const { calls } = offline(t, ({ url }) =>
		url.startsWith("https://api.") ? json({}, { status: 404 }) : "<p>Page</p>",
	);
	for (const url of pages) assert.equal((await readPage({ url })).text, "Page");
	assert.deepEqual(
		calls.map(({ url }) => url).filter((url) => url.startsWith("https://github.com")),
		pages,
	);
});
it("tells an empty file on GitHub and a branch it can't find from one too large", async (t) => {
	offline(t, [
		json({ size: 0, ...base64("") }),
		json({}, { status: 404 }),
		json({ size: 2_000_000, encoding: "none", content: "" }),
	]);
	const read = (path: string) => readPage({ url: `https://github.com/a/b/blob/${path}` });
	assert.equal((await read("main/empty")).text, "(empty file)");
	await assert.rejects(read("feature/x/src"), /branch with a slash/);
	await assert.rejects(read("main/large"), /up to 1 MB/);
});

/** Node lets go of an ended process a moment after its close. */
async function noChild() {
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(process.getActiveResourcesInfo().includes("ProcessWrap"), false);
}
const url = "https://site.test/a.pdf";
const pdf = (data: string | Buffer, type = "application/pdf") => ({ type, data });
it("reads the text of a PDF, page by page", async (t) => {
	offline(t, [pdf(pdfOf(["Hello PDF", "Second page"])), pdf(pdfOf(["Octets"]), "application/octet-stream")]);
	assert.deepEqual(await readPage({ url }), { text: "Hello PDF\n\nSecond page", nextOffset: null });
	assert.equal((await readPage({ url })).text, "Octets");
});
it("says why a PDF gives no text: damaged, locked, only images, too large", async (t) => {
	offline(t, [
		pdf("%PDF-1.4 broken"),
		pdf(pdfOf(["Secret"], "locked")),
		pdf(pdfOf([""])),
		pdf(Buffer.alloc(2_000_001, 32)),
	]);
	await assert.rejects(readPage({ url }), /damaged or not a PDF/);
	await assert.rejects(readPage({ url }), /locked with a password/);
	await assert.rejects(readPage({ url }), /holds no text/);
	await assert.rejects(readPage({ url }), /Download limit/);
});
it("reads only the first pages of a long PDF and says so", async (t) => {
	offline(t, [pdf(pdfOf(Array.from({ length: 201 }, (_, n) => `Page ${n + 1}.`)))]);
	const { text, note } = (await readPage({ url })) as { text: string; note?: string };
	assert.match(text, /Page 200\.$/);
	assert.equal(note, "Only the first 200 of 201 pages were read, up to 500000 characters.");
});
it("blames memory only for what memory ended", async () => {
	const broken = fileURLToPath(new URL("../biome.json", import.meta.url));
	await assert.rejects(pdfText(pdfOf(["text"]), broken), /the process that reads it failed/);
});
it("hands on all the text of a long PDF, and reads several at once in turn", async (t) => {
	const line = "All of this text has to arrive, whatever a pipe holds. ".repeat(60);
	const pages = Array.from({ length: 120 }, (_, n) => `${n}: ${line}`);
	offline(t, Array(3).fill(pdf(pdfOf(pages.map((text) => Buffer.from(`BT /F1 0.01 Tf 20 100 Td (${text}) Tj ET`))))));
	const offset = 390_000;
	for (const { text } of await Promise.all([1, 2, 3].map(() => readPage({ url, offset }))))
		assert.equal(text.includes("119: All of this text"), true);
});
it("ends a PDF that unpacks to too much, and nothing but its own process", async (t) => {
	const text = Buffer.concat([
		Buffer.from("BT /F1 0.000001 Tf 20 100 Td ("),
		Buffer.alloc(20_000_000, "a"),
		Buffer.from(") Tj ET"),
	]);
	const bombs = [text, Buffer.alloc(600_000_000, " ")].map((page) => pdfOf([page]));
	for (const bomb of bombs) assert.equal(bomb.length < 2_000_000, true);
	offline(
		t,
		bombs.map((bomb) => pdf(bomb)),
	);
	// The first may also be read within the limit, up to the text's own.
	await readPage({ url }).then(
		({ note }) => assert.match(String(note), /up to 500000 characters/),
		(error) => assert.match(error.message, /too much memory|too long to read/),
	);
	await assert.rejects(readPage({ url }), /needs too much memory/);
	await noChild();
});
it("ends the process of a PDF when the caller cancels", async (t) => {
	offline(t, [pdf(pdfOf(Array.from({ length: 199 }, () => "Page")))]);
	const control = new AbortController();
	const reading = readPage({ url }, control.signal);
	setTimeout(() => control.abort(), 30);
	await assert.rejects(reading, /Cancelled/);
	await noChild();
});
