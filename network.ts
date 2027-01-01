import dns from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

function allowed(address: string) {
	const ip = ipaddr.parse(address);
	return (
		address !== "168.63.129.16" &&
		ip.range() === "unicast" &&
		(ip.kind() === "ipv4" || ip.toByteArray()[0] >> 5 === 1)
	);
}

async function connect(url: URL, signal: AbortSignal, body?: string) {
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (
		!["http:", "https:"].includes(url.protocol) ||
		url.username ||
		url.password ||
		/(^|\.)(localhost|metadata\.google\.internal)\.?$/i.test(host) ||
		url.href.length > 8192
	)
		throw Error("Blocked URL");
	const addresses = isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
	signal.throwIfAborted();
	if (!addresses.length || !addresses.every(allowed)) throw Error("Blocked address");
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
				method: body ? "POST" : "GET",
				path: url.pathname + url.search,
				headers: {
					Host: url.host,
					"Accept-Encoding": "identity",
					...(body ? { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } : {}),
				},
			},
			resolve,
		);
		req.on("error", reject);
		req.end(body);
	});
}

async function download(url: URL, signal: AbortSignal, body?: string) {
	for (let redirects = 0; ; redirects++) {
		const res = await connect(url, signal, body);
		try {
			const code = res.statusCode ?? 0;
			if (!body && [301, 302, 303, 307, 308].includes(code) && res.headers.location) {
				if (redirects >= 3) throw Error("Redirect limit");
				url = new URL(res.headers.location, url);
				continue;
			}
			if (code !== 200) throw Error("HTTP failure");
			if (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity")
				throw Error("Unsupported encoding");
			const chunks: Buffer[] = [];
			let size = 0;
			for await (const chunk of res) {
				size += chunk.length;
				if (size > 2_000_000) throw Error("Download limit");
				chunks.push(chunk);
			}
			return {
				type: res.headers["content-type"]?.split(";")[0].trim().toLowerCase(),
				text: Buffer.concat(chunks).toString(),
			};
		} finally {
			res.destroy();
		}
	}
}

export async function request(url: URL, cancel?: AbortSignal, body?: string) {
	const deadline = AbortSignal.timeout(15000);
	const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
	signal.throwIfAborted();
	// DNS lookup itself is not abortable.
	return Promise.race([
		download(url, signal, body),
		new Promise<never>((_, reject) =>
			signal.addEventListener("abort", () => reject(Error("Cancelled")), { once: true }),
		),
	]);
}
