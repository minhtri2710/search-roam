// Pages of public GitHub repositories through api.github.com, without a sign-in. Which pages these are is adapted from
// pi-search's src/fetch/github.ts, see LICENSE.pi-search.
import { request, WebError } from "./network.ts";

const API = "https://api.github.com/";

/** The API's address for a page on github.com: a repository, folder, file or commit. Any other page is read as it is. */
export function githubPath(
	url: URL,
): { repo: string; kind: "repo" | "tree" | "blob" | "commit"; rest: string; ref: string } | null {
	if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
	const [owner, name, kind, ref, ...path] = url.pathname.split("/").filter(Boolean);
	if (!/^[\w.-]+$/.test(owner ?? "") || !/^[\w.-]+$/.test(name ?? "")) return null;
	const repo = `${owner}/${name.replace(/\.git$/, "")}`;
	if (kind === undefined) return { repo, kind: "repo", rest: "", ref: "" };
	if (ref === undefined || (kind !== "tree" && kind !== "blob" && kind !== "commit")) return null;
	if (kind === "blob" && !path.length) return null;
	return { repo, kind, rest: path.join("/"), ref };
}

async function get(path: string, signal?: AbortSignal, missing = false) {
	const ask = {
		...{ signal, anyStatus: true },
		headers: {
			Accept: "application/vnd.github+json",
			"User-Agent": "search-roam",
			"X-GitHub-Api-Version": "2022-11-28",
		},
	};
	let answer = await request(new URL(path, API), ask);
	// A renamed repository: followed once, and only within the API.
	const to = answer.headers.location;
	if (
		[301, 302, 307, 308].includes(answer.status) &&
		to !== undefined &&
		URL.canParse(to, API) &&
		new URL(to, API).origin === new URL(API).origin
	)
		answer = await request(new URL(to, API), ask);
	const { status, headers, text } = answer;
	if (status === 404 && missing) return undefined;
	if (status === 404)
		throw new WebError("GitHub has no such public page: it is private, moved or doesn't exist.", 404);
	if (status === 429 || (status === 403 && headers["x-ratelimit-remaining"] === "0"))
		throw new WebError("GitHub rate limit: requests without a sign-in are used up for now (60 an hour).", status);
	if (status !== 200) throw new WebError(`GitHub failed: HTTP ${status}.`, status);
	try {
		return JSON.parse(text);
	} catch {
		throw new WebError("GitHub answered, but its format is not recognized.");
	}
}

const decoded = (file: { encoding?: unknown; content?: unknown } | undefined) =>
	file?.encoding === "base64" && typeof file.content === "string" ? Buffer.from(file.content, "base64") : undefined;
const listed = (rows: unknown) =>
	(Array.isArray(rows) ? rows : [])
		.map((row) => `${row?.type === "dir" ? "[folder]" : "[file]"} ${row?.name}`)
		.join("\n");

function plain(ref: string) {
	try {
		return decodeURIComponent(ref);
	} catch {
		throw new WebError("Invalid address: this is not a URL.");
	}
}

export async function readGitHub(
	{ repo, kind, rest, ref }: NonNullable<ReturnType<typeof githubPath>>,
	signal?: AbortSignal,
) {
	const at = `repos/${repo}`;
	if (kind === "repo") {
		const about = await get(at, signal, true);
		// A page of GitHub's own (topics/javascript) looks like a repository until the API knows none of that name.
		if (about === undefined) return undefined;
		const { description, default_branch: branch } = about;
		const readme = decoded(await get(`${at}/readme`, signal, true))?.toString();
		const body = readme ?? listed(await get(`${at}/contents`, signal, true));
		return `${repo} (branch ${branch})\n${description ?? ""}\n\n${body}`.trim();
	}
	if (kind === "commit") {
		const { commit, files } = await get(`${at}/commits/${ref}`, signal);
		const changes = (Array.isArray(files) ? files : []).map(
			(file) => `${file?.status} ${file?.filename} +${file?.additions} -${file?.deletions}\n${file?.patch ?? ""}`,
		);
		return `${commit?.message ?? ""}\n\n${changes.join("\n\n")}`.trim();
	}
	// The path came out of a URL, so it is encoded already; the branch goes into the query once decoded.
	const data = await get(`${at}/contents/${rest}?ref=${encodeURIComponent(plain(ref))}`, signal, true);
	if (data === undefined)
		throw new WebError(
			`GitHub has no such public page on the branch ${ref}. A branch with a slash in its name can't be told from the path: read raw.githubusercontent.com instead.`,
			404,
		);
	if (Array.isArray(data)) return listed(data);
	if (data.size === 0) return "(empty file)";
	const bytes = decoded(data);
	if (!bytes?.length)
		throw new WebError("GitHub gives this file's text only up to 1 MB: read its raw.githubusercontent.com address.");
	if (bytes.includes(0)) throw new WebError("Unsupported page type: this file on GitHub is not text.");
	return bytes.toString();
}
