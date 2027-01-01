import assert from "node:assert/strict";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { it, type TestContext } from "node:test";
import { readPage, search } from "../web-data.ts";

function offline(t: TestContext, responses: string[] = []) {
	const addresses = ["8.8.8.8"];
	const dnsMock = t.mock.method(dns, "lookup", async () => addresses.map((address) => ({ address })));
	const calls: http.RequestOptions[] = [];
	function send(options: http.RequestOptions, receive: (res: Readable) => void) {
		calls.push(options);
		return {
			on() {},
			end() {
				const data = responses.shift();
				assert.notEqual(data, undefined);
				const location = data?.startsWith(">") ? data.slice(1) : undefined;
				receive(
					Object.assign(Readable.from([Buffer.from(data ?? "")]), {
						statusCode: location ? 302 : 200,
						headers: { location, "set-cookie": "x=1", "content-type": "text/html" },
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
	await assert.rejects(pending, /Cancelled/);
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
