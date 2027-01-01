import dns from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

/** A failure told in the plugin's own words: the only kind whose message reaches the agent. */
export class WebError extends Error {
	override name = "WebError";
	readonly status?: number;
	constructor(message: string, status?: number) {
		super(message);
		this.status = status;
	}
}

/** What a request adds. With `headers` (a key may be in them) or a `body`, no redirect is followed. */
export type Ask = {
	readonly signal?: AbortSignal;
	readonly body?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly method?: "DELETE";
	readonly seconds?: number;
	readonly megabytes?: number;
	/** Answers every HTTP status instead of refusing all but 200. */
	readonly anyStatus?: boolean;
};

function allowed(address: string) {
	const ip = ipaddr.parse(address);
	return (
		address !== "168.63.129.16" &&
		ip.range() === "unicast" &&
		(ip.kind() === "ipv4" || ip.toByteArray()[0] >> 5 === 1)
	);
}

/** Refuses `url` unless it is a public HTTP(S) one; answers its host and the addresses it has now. */
export async function checkPublic(url: URL, signal: AbortSignal) {
	if (url.href.length > 8192) throw new WebError("URL limit: more than 8192 characters.");
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (
		!["http:", "https:"].includes(url.protocol) ||
		url.username ||
		url.password ||
		/(^|\.)(localhost|metadata\.google\.internal)\.?$/i.test(host)
	)
		throw new WebError("Blocked address: only public HTTP(S) URLs without credentials.");
	const addresses = isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
	signal.throwIfAborted();
	if (!addresses.length || !addresses.every(allowed)) throw new WebError("Blocked address: the host is not public.");
	return { host, addresses };
}

async function connect(url: URL, signal: AbortSignal, { body, headers, method }: Ask) {
	const { host, addresses } = await checkPublic(url, signal);
	// Connect to the validated literal; preserve the original HTTP host and TLS identity.
	const client = url.protocol === "https:" ? https : http;
	return new Promise<IncomingMessage>((resolve, reject) => {
		const req = client.request(
			{
				hostname: addresses[0],
				port: url.port || undefined,
				servername: isIP(host) ? undefined : host,
				agent: false,
				signal,
				method: method ?? (body ? "POST" : "GET"),
				path: url.pathname + url.search,
				headers: {
					Host: url.host,
					"Accept-Encoding": "identity",
					...headers,
					...(body ? { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } : {}),
				},
			},
			resolve,
		);
		req.on("error", reject);
		req.end(body);
	});
}

async function download(url: URL, signal: AbortSignal, ask: Ask) {
	const { body, headers, anyStatus, megabytes = 2 } = ask;
	for (let redirects = 0; ; redirects++) {
		const res = await connect(url, signal, ask);
		try {
			const code = res.statusCode ?? 0;
			if (!body && !headers && [301, 302, 303, 307, 308].includes(code) && res.headers.location) {
				if (redirects >= 3) throw new WebError("Redirect limit: more than 3 redirects.");
				if (!URL.canParse(res.headers.location, url.href)) throw new WebError("Invalid URL in a redirect.");
				url = new URL(res.headers.location, url);
				continue;
			}
			if (code !== 200 && !anyStatus) throw new WebError(`HTTP error ${code}.`, code);
			if (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity")
				throw new WebError("Unsupported page type: the answer is compressed.");
			const chunks: Buffer[] = [];
			let size = 0;
			try {
				for await (const chunk of res) {
					size += chunk.length;
					if (size > megabytes * 1_000_000) throw new WebError(`Download limit: more than ${megabytes} MB.`);
					chunks.push(chunk);
				}
			} catch (error) {
				if (error instanceof WebError) throw error;
				throw new WebError("Connection lost: the answer broke off before its end.");
			}
			const bytes = Buffer.concat(chunks);
			return {
				status: code,
				headers: res.headers,
				type: res.headers["content-type"]?.split(";")[0].trim().toLowerCase(),
				bytes,
				text: bytes.toString(),
			};
		} finally {
			res.destroy();
		}
	}
}

const TLS = /^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_(GET_ISSUER|VERIFY)|EPROTO$)/;
/** A certificate or TLS failure in the plugin's words; every other error as it came. */
function named(error: unknown): never {
	if (TLS.test(String((error as { code?: unknown } | null)?.code)))
		throw new WebError("Secure connection failed: the site's certificate or TLS setup is not valid.");
	throw error;
}

export async function request(url: URL, ask: Ask = {}) {
	const { signal: cancel, seconds = 15 } = ask;
	const deadline = AbortSignal.timeout(seconds * 1000);
	const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
	signal.throwIfAborted();
	// DNS lookup itself is not abortable.
	return Promise.race([
		download(url, signal, ask).catch(named),
		new Promise<never>((_, reject) =>
			signal.addEventListener(
				"abort",
				() =>
					reject(
						new WebError(deadline.aborted ? `Time limit: no full answer within ${seconds} s.` : "Cancelled."),
					),
				{
					once: true,
				},
			),
		),
	]);
}
