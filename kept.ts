// What Firecrawl read for this session, in memory, so that reading on costs nothing. Gone after an hour or a restart.
import { WebError } from "./network.ts";
import { part } from "./web-data.ts";

type Kept = { readonly url: string; readonly title: string; readonly text: string; readonly at: number };
const AGE_MS = 3_600_000;
const COUNT = 60;

export function keeper(now = Date.now) {
	const kept = new Map<string, Kept>();
	let last = 0;
	const fresh = () => {
		for (const [id, { at }] of kept) if (now() - at > AGE_MS || kept.size > COUNT) kept.delete(id);
		return kept;
	};
	return {
		keep(page: Omit<Kept, "at">) {
			const id = `p${++last}`;
			kept.set(id, { ...page, at: now() });
			fresh();
			return id;
		},
		read({ id, offset }: { id?: string; offset?: number }) {
			if (id === undefined)
				return [...fresh()].map(([id, { url, title, text }]) => ({ id, url, title, length: text.length }));
			const page = fresh().get(id);
			if (page === undefined)
				throw new WebError("Nothing is kept under this id any more: pages are kept for an hour.");
			return { id, url: page.url, title: page.title, ...part(page.text, offset) };
		},
	};
}
