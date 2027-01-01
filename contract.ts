import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { searchPlugin } from "./plugin.ts";

// The tools that need no key and cost nothing. Two kinds, so that the first one's stored switches stay as version 0.1.0
// wrote them: a switch more would be a new version of them, which 0.1.0 refuses when a person goes back to it.
export const SEARCH_SWITCHES = ["search", "read"] as const;
export const SearchToolsKind = searchPlugin.thing("tools", toolSwitches(SEARCH_SWITCHES, "Web search"));
export type SearchToolsId = IdOf<typeof SearchToolsKind>;
export const LOOKUP_SWITCHES = ["code", "docs", "repo"] as const;
export const LookupKind = searchPlugin.thing("lookup", toolSwitches(LOOKUP_SWITCHES, "Code and docs lookup"));

/** What spends money or credits of a person's own key. Each is off until a person turns it on. */
export const PAID = ["exa", "parallel", "brave", "scrape", "crawl"] as const;
export const Paid = oneOf(...PAID);
export type Paid = Static<typeof Paid>;

/** The paid switches: people's alone, so that no agent turns on what costs money. The nearest one decides. */
export const PaidKind = searchPlugin.thing("paid", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	// Hiding or removing a place's own switches puts those above in effect again, which may cost money.
	placeAtLeast: { people: editor, agents: admin },
	override: true,
	input: obj({ on: arr(Paid) }),
	state: { on: arr(Paid) },
	methods: { turn: method(obj({ service: Paid, on: bool() })) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["on"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "turn"], atLeast: editor },
	},
	seed: { name: "Paid web search", input: { on: [] } },
});

export const SERVICES = ["exa", "parallel", "brave", "firecrawl"] as const;
export const Service = oneOf(...SERVICES);
export type Service = Static<typeof Service>;

/** One in Pi: where the keys are entered, and the thing that Pi's Secrets keep them for. */
export const KeysKind = searchPlugin.thing("keys", {
	version: 1,
	input: obj({}),
	ticks: { view: { label: messages.message("tickRead"), atLeast: admin, for: "people", gives: [] } },
	seed: { name: "Web search keys", input: {} },
});

/** For Pi's owners alone. A key goes in and never comes out. */
export const KeyDesk = searchPlugin.remote("key-desk", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { saved: arr(Service) },
	methods: {
		save: method(obj({ service: Service, key: str({ min: 1, max: 500 }) })),
		remove: method(obj({ service: Service })),
	},
});

const Found = obj({ title: str(), url: str(), snippet: str(), published: opt(str()) });
export type Found = Static<typeof Found>;
export const Query = obj({
	query: str(),
	limit: int({ min: 1, max: 10 }),
	deep: opt(bool()),
	sites: opt(arr(str())),
	notSites: opt(arr(str())),
	after: opt(str()),
	before: opt(str()),
});
export type Query = Static<typeof Query>;

const Page = obj({ url: str(), title: str(), status: union([int(), nul()]), text: str() });
export type Page = Static<typeof Page>;
/** `broken`: out of allowance, failed or without a key, so another service may answer instead. */
const Problem = obj({ problem: str(), broken: bool() });
const Searched = obj({ results: arr(Found), cost: opt(str()) });
const Scraped = obj({ pages: arr(Page), credits: union([int(), nul()]), note: opt(str()) });
export type Scraped = Static<typeof Scraped>;
export const Crawl = obj({
	url: str(),
	limit: int({ min: 1, max: 20 }),
	depth: int({ min: 0, max: 3 }),
	include: opt(arr(str())),
	exclude: opt(arr(str())),
});
export type Crawl = Static<typeof Crawl>;

/** For a session's worker alone: a request made with a saved key, which stays on the server. */
export const PaidCalls = searchPlugin.remote("paid-calls", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		search: method(obj({ service: oneOf("exa", "parallel", "brave"), query: Query }), union([Searched, Problem])),
		scrape: method(obj({ url: str() }), union([Scraped, Problem])),
		crawl: method(Crawl, union([Scraped, Problem])),
	},
});
