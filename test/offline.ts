// No test reaches the network: every request answers from a list, or from a function in a service's place.
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readPage as read } from "../web-data.ts";

export type Reply =
	| string
	| {
			status?: number;
			type?: string;
			headers?: Record<string, string>;
			data?: string | Buffer;
			error?: Error;
			breaks?: boolean;
			/** Milliseconds until the answer comes. */
			after?: number;
	  };
export type Asked = https.RequestOptions & { url: string; body?: string };

/** `replies`: one after the other (a text starting with > is a redirect there), or what answers each request. */
export function offline(t: TestContext, replies: Reply[] | ((asked: Asked) => Reply) = []) {
	const addresses = ["8.8.8.8"];
	const dnsMock = t.mock.method(dns, "lookup", async () => addresses.map((address) => ({ address })));
	const calls: Asked[] = [];
	function send(options: http.RequestOptions, receive: (res: Readable) => void) {
		let fail = (_error: Error) => {};
		return {
			on(name: string, listener: (error: Error) => void) {
				if (name === "error") fail = listener;
			},
			end(body?: string) {
				const host = (options.headers as Record<string, string>).Host;
				const asked = { ...options, url: `https://${host}${options.path}`, body };
				calls.push(asked);
				const reply = Array.isArray(replies) ? replies.shift() : replies(asked);
				assert.notEqual(reply, undefined);
				const {
					status = 200,
					type = "text/html",
					data = "",
					...more
				} = typeof reply === "object" ? reply : { data: reply };
				if (more.error) return fail(more.error);
				const location = typeof data === "string" && data.startsWith(">") ? data.slice(1) : undefined;
				async function* stream() {
					yield Buffer.from(data as string);
					if (more.breaks) throw Object.assign(new Error("aborted 10.9.8.7"), { code: "ECONNRESET" });
				}
				const answer = () =>
					receive(
						Object.assign(Readable.from(stream()), {
							statusCode: location ? 302 : status,
							headers: { location, "set-cookie": "x=1", "content-type": type, ...more.headers },
						}),
					);
				if (more.after) setTimeout(answer, more.after);
				else answer();
			},
		};
	}
	t.mock.method(http, "request", send);
	t.mock.method(https, "request", send);
	return { addresses, calls, dnsMock };
}

/** An MCP answer as Exa and DeepWiki send it. */
export const mcp = (text: string, more = {}) =>
	`event: message\ndata: ${JSON.stringify({ result: { content: [{ type: "text", text }], ...more }, jsonrpc: "2.0", id: 1 })}\n\n`;
/** Exa's answer of web_search_advanced_exa, as seen live on 2027-01-01; without results it has no list. */
export const exa = (results?: object[]) =>
	mcp(JSON.stringify({ requestId: "r1", resolvedSearchType: "", results, searchTime: 1 }));
export const exaLimit = mcp("You've hit the limit", { isError: true, _meta: { "ai.exa/rateLimited": true } });
export const row = (title: string, url = "https://site.test/", highlights = ["Info"]) => ({
	id: url,
	url,
	title,
	highlights,
});

const pdfChild = fileURLToPath(new URL("../pdf-child.mjs", import.meta.url));
export const readPage = (args: { url: string; offset?: number }, signal?: AbortSignal) => read(args, pdfChild, signal);
