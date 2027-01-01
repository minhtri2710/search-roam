import assert from "node:assert/strict";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { it, type TestContext } from "node:test";
import { readPage, search } from "../web-data.ts";

type Reply = string | { status?: number; type?: string; data: string };
function offline(t: TestContext, responses: Reply[] = []) {
	const addresses = ["8.8.8.8"];
	const dnsMock = t.mock.method(dns, "lookup", async () => addresses.map((address) => ({ address })));
	const calls: http.RequestOptions[] = [];
	function send(options: http.RequestOptions, receive: (res: Readable) => void) {
		calls.push(options);
		return {
			on() {},
			end() {
				const reply = responses.shift();
				assert.notEqual(reply, undefined);
				const { status = 200, type = "text/html", data } = typeof reply === "object" ? reply : { data: reply };
				const location = data?.startsWith(">") ? data.slice(1) : undefined;
				receive(
					Object.assign(Readable.from([Buffer.from(data ?? "")]), {
						statusCode: location ? 302 : status,
						headers: { location, "set-cookie": "x=1", "content-type": type },
					}),
				);
			},
		};
	}
	t.mock.method(http, "request", send);
	t.mock.method(https, "request", send);
	return { addresses, calls, dnsMock };
}
const url = "https://site.test/page";
it("blocks non-web schemes, credentials, localhost, private, metadata and mapped IP literals before DNS or HTTP", async (t) => {
	const { calls, dnsMock } = offline(t);
	for (const target of [
		"file:///a",
		"ftp://site.test",
		"https://user:pass@site.test",
		...[
			"localhost.",
			"app.localhost",
			"127.1",
			"0x7f000001",
			"0.0.0.0",
			"10.0.1.2",
			"192.168.0.1",
			"172.31.0.1",
			"100.100.100.200",
			"169.254.169.254",
			"168.63.129.16",
			"metadata.google.internal",
			"[::1]",
			"[fd00::a]",
			"[fe80::1]",
			"[::ffff:127.0.0.1]",
			"[64:ff9b::a00:1]",
		].map((h) => `http://${h}`),
	])
		await assert.rejects(readPage({ url: target }), /Blocked/);
	assert.equal(calls.length, 0);
	assert.equal(dnsMock.mock.callCount(), 0);
});
it("rejects private and mixed DNS answers before connecting", async (t) => {
	const { addresses, calls } = offline(t);
	addresses[0] = "10.0.0.2";
	await assert.rejects(readPage({ url }), /Blocked/);
	addresses.push("8.8.8.8");
	await assert.rejects(readPage({ url }), /Blocked/);
	assert.equal(calls.length, 0);
});
it("pins IP with original TLS name and rechecks redirect literals, credentials and DNS changes", async (t) => {
	const { dnsMock, calls } = offline(t, [">http://169.254.169.254/", ">https://a:b@site.test/", ">/again"]);
	dnsMock.mock.mockImplementationOnce(async () => [{ address: "127.0.0.1", family: 4 }], 3);
	for (let n = 0; n < 3; n++) await assert.rejects(readPage({ url }), /Blocked/);
	assert.equal(calls.length, 3);
	for (const call of calls) {
		assert.equal(call.hostname, "8.8.8.8");
		assert.equal((call as https.RequestOptions).servername, "site.test");
	}
});
it("bounds redirects and stream bytes; no cookies or auth on hops", async (t) => {
	const { calls } = offline(t, [...Array(4).fill(">/next"), "a".repeat(2000001)]);
	await assert.rejects(readPage({ url }), /Redirect limit/);
	assert.equal(calls.length, 4);
	for (const call of calls) {
		assert.deepEqual(call.headers, { Host: "site.test", "Accept-Encoding": "identity" });
		assert.equal(call.auth, undefined);
	}
	await assert.rejects(readPage({ url }), /Download limit/);
});
it("deadline covers pending DNS without opening a connection", async (t) => {
	const { calls, dnsMock } = offline(t);
	dnsMock.mock.mockImplementation(() => new Promise<never>(() => {}));
	const control = new AbortController();
	t.mock.method(AbortSignal, "timeout", (ms: number) => {
		assert.equal(ms, 15000);
		return control.signal;
	});
	const pending = readPage({ url });
	control.abort();
	await assert.rejects(pending, /Time limit/);
	assert.equal(calls.length, 0);
});
it("rejects deeply nested markup during parsing", async (t) => {
	offline(t, ["<span>".repeat(257)]);
	await assert.rejects(readPage({ url }), /HTML nesting limit/);
});
it("extracts HTML text and follows offsets", async (t) => {
	const html = `<script>secret</script><p>${"x".repeat(11999)}</p><div>A &amp; B</div>`;
	offline(t, [html, html]);
	const first = await readPage({ url });
	assert.equal(first.text.length, 12000);
	assert.equal(first.nextOffset, 12000);
	assert.deepEqual(await readPage({ url, offset: first.nextOffset }), { text: "A & B", nextOffset: null });
});
it("limits Exa results and never follows a POST redirect", async (t) => {
	const item = "Title: Page\nURL: https://site.test/\nHighlights:\nInfo";
	const { calls } = offline(t, [
		`data: ${JSON.stringify({ result: { content: [{ text: [item, item].join("\n---\n") }] } })}`,
		">https://other.test",
	]);
	assert.deepEqual(await search({ query: "sample", limit: 1 }), [
		{ title: "Page", url: "https://site.test/", snippet: "Info" },
	]);
	await assert.rejects(search({ query: "sample" }));
	assert.equal(calls.length, 2);
	assert.equal(calls[0].path, "/mcp");
	assert.doesNotMatch(JSON.stringify(calls[0].headers), /authorization|cookie|key/i);
});
// The shapes below are Exa's own: seen live on 2027-01-01 or in exa-mcp-server 3.7.0.
function exa(text: string, more = {}) {
	return `event: message\ndata: ${JSON.stringify({ result: { content: [{ type: "text", text }], ...more } })}\n\n`;
}
it("tells Exa's empty answer from one it can't read", async (t) => {
	offline(t, [
		exa("No search results found. Please try a different query."),
		exa("Note: a\n\nNo search results found. Please try a different query."),
		exa("1. Demo <https://site.test/>"),
		exa("", { content: [] }),
		"data: {broken",
		"null",
	]);
	assert.deepEqual(await search({ query: "sample" }), []);
	assert.deepEqual(await search({ query: "sample" }), []);
	for (let n = 0; n < 4; n++) await assert.rejects(search({ query: "sample" }), /format is not recognized/);
});
it("keeps the first result when Exa puts a note before it", async (t) => {
	offline(t, [
		exa("Note: No results matched the site restriction.\n\nTitle: Page\nURL: https://site.test/\nText: Info"),
	]);
	assert.equal((await search({ query: "sample", limit: 1 }))[0]?.title, "Page");
});
it("names Exa's rate limit apart from its other failures", async (t) => {
	offline(t, [
		exa("You've hit the limit", { isError: true, _meta: { "ai.exa/rateLimited": true } }),
		{ status: 429, data: "slow down" },
		exa("web_search_exa error (500): secret-detail", { isError: true }),
		JSON.stringify({ error: { code: -32602, message: "secret-detail" } }),
		{ status: 503, data: "secret-detail" },
	]);
	for (let n = 0; n < 2; n++) await assert.rejects(search({ query: "sample" }), /Exa rate limit/);
	for (let n = 0; n < 2; n++) await assert.rejects(search({ query: "sample" }), /^WebError: Exa reported an error/);
	await assert.rejects(search({ query: "sample" }), /Exa failed: HTTP 503/);
});
it("names a page's HTTP status and an unsupported type", async (t) => {
	offline(t, [
		{ status: 404, data: "gone" },
		{ type: "image/png", data: "x" },
	]);
	await assert.rejects(readPage({ url }), /HTTP error 404/);
	await assert.rejects(readPage({ url }), /Unsupported page type/);
});
it("does not call results it had to drop an empty answer", async (t) => {
	const long = `https://site.test/${"a".repeat(2100)}`;
	offline(t, [exa(`Title: A\nURL: ${long}\n\n---\n\nTitle: B\nURL: https://a:b@site.test/\nText: Info`)]);
	await assert.rejects(search({ query: "sample" }), /format is not recognized|could be used/);
});
it("reads results with Unicode line separators and after a note of several lines", async (t) => {
	offline(t, [
		exa("Title: Page\nURL: https://site.test/\nText: one\u2028two"),
		exa("Note: one\ntwo\n\nTitle: Page\nURL: https://site.test/\nText: Info"),
	]);
	for (let n = 0; n < 2; n++) assert.equal((await search({ query: "sample" }))[0]?.title, "Page");
});
it("names an overlong URL, a broken redirect and the caller's cancel", async (t) => {
	offline(t, [">http://[", "x"]);
	await assert.rejects(readPage({ url: `${url}?${"a".repeat(8192)}` }), /URL limit/);
	await assert.rejects(readPage({ url }), /Invalid URL/);
	const control = new AbortController();
	const pending = readPage({ url }, control.signal);
	control.abort();
	await assert.rejects(pending, /Cancelled/);
});
