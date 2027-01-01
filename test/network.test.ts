import assert from "node:assert/strict";
import type https from "node:https";
import { it } from "node:test";
import { searchExa } from "../services.ts";
import { exa, exaLimit, mcp, offline, readPage, row } from "./offline.ts";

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
const search = (limit = 5) => searchExa({ query: "sample", limit });
it("limits Exa results and never follows a POST redirect", async (t) => {
	const { calls } = offline(t, [exa([row("Page"), row("Other")]), ">https://other.test"]);
	assert.deepEqual(await search(1), [{ title: "Page", url: "https://site.test/", snippet: "Info" }]);
	await assert.rejects(search(), /Exa failed: HTTP 302/);
	assert.equal(calls.length, 2);
	assert.equal(calls[0].url, "https://mcp.exa.ai/mcp?tools=web_search_advanced_exa");
	assert.doesNotMatch(JSON.stringify(calls[0].headers), /authorization|cookie|key/i);
});
it("tells Exa's empty answer from one it can't read", async (t) => {
	offline(t, [
		exa(),
		exa([]),
		mcp("No search results found."),
		mcp('{"requestId":"r1","error":"x"}'),
		mcp("", { content: [] }),
		"data: {broken",
		"null",
	]);
	assert.deepEqual(await search(), []);
	assert.deepEqual(await search(), []);
	for (let n = 0; n < 5; n++) await assert.rejects(search(), /format is not recognized/);
});
it("keeps the results beside a note, also one that says none were found", async (t) => {
	const results = { text: JSON.stringify({ requestId: "r1", results: [row("Page")] }) };
	const note = { text: "Note: for the strict filter:\nNo search results found\nso it was widened." };
	offline(t, [mcp("", { content: [note, results] }), mcp("", { content: [results, note] })]);
	for (let n = 0; n < 2; n++) assert.equal((await search())[0]?.title, "Page");
});
it("names Exa's rate limit apart from its other failures", async (t) => {
	offline(t, [
		exaLimit,
		{ status: 429, data: "slow down" },
		mcp("error (500): secret-detail", { isError: true }),
		JSON.stringify({ error: { code: -32602, message: "secret-detail" } }),
		{ status: 503, data: "secret-detail" },
	]);
	for (let n = 0; n < 2; n++) await assert.rejects(search(), /Exa rate limit/);
	for (let n = 0; n < 2; n++) await assert.rejects(search(), /^ServiceError: Exa reported an error\.$/);
	await assert.rejects(search(), /Exa failed: HTTP 503/);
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
	offline(t, [
		exa([
			row("A", `https://site.test/${"a".repeat(2100)}`),
			row("B", "https://a:b@site.test/"),
			row("C", "file:///c"),
		]),
	]);
	await assert.rejects(search(), /no result could be used/);
});
it("keeps a result whose title or text has Unicode line separators", async (t) => {
	offline(t, [exa([row("One\u2028two", undefined, ["a\u2029b"])])]);
	assert.deepEqual(await search(), [{ title: "One\u2028two", url: "https://site.test/", snippet: "a\u2029b" }]);
});
it("names a bad certificate, a broken connection and a compressed page for what they are", async (t) => {
	const failed = (code: string) => ({ error: Object.assign(new Error("outside 10.9.8.7"), { code }) });
	offline(t, [
		...["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "EPROTO"].map(failed),
		{ data: "half", breaks: true },
		{ data: "x", headers: { "content-encoding": "gzip" } },
		failed("ECONNREFUSED"),
	]);
	for (let n = 0; n < 4; n++) await assert.rejects(readPage({ url }), /^WebError: Secure connection failed/);
	await assert.rejects(readPage({ url }), /^WebError: Connection lost/);
	await assert.rejects(readPage({ url }), /^WebError: Unsupported page type: the answer is compressed/);
	// Left to the tool, which tells it in words of its own.
	await assert.rejects(readPage({ url }), { code: "ECONNREFUSED" });
});
it("names an overlong URL, a broken redirect and the caller's cancel", async (t) => {
	const { calls } = offline(t, [">http://[", "x"]);
	await assert.rejects(readPage({ url: `${url}?${"a".repeat(8192)}` }), /^WebError: URL limit/);
	assert.equal(calls.length, 0);
	await assert.rejects(readPage({ url: "nonsense" }), /^WebError: Invalid address/);
	await assert.rejects(readPage({ url }), /^WebError: Invalid URL in a redirect/);
	const control = new AbortController();
	const pending = readPage({ url }, control.signal);
	control.abort();
	await assert.rejects(pending, /Cancelled/);
});
