import {
	admin,
	arr,
	bool,
	editor,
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
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { searchPlugin } from "./plugin.ts";

/** The free tools, each with a switch. */
export const TOOLS = ["search", "read", "code", "docs", "repo"] as const;

/** What spends money or credits of a person's own key. Each is off until a person turns it on. */
export const PAID = ["exa", "parallel", "brave", "scrape", "crawl"] as const;
export const Paid = oneOf(...PAID);
export type Paid = Static<typeof Paid>;

const switches = toolSwitches(TOOLS, "Web search");
/** All there is to set: the free tools, which agents may switch too, and what is paid, which people alone turn on. */
export const SearchKind = searchPlugin.thing("tools", {
	...switches,
	version: 2,
	// Hiding or removing a place's own switches puts those above in effect again, which may cost money.
	placeAtLeast: { people: editor, agents: admin },
	state: { ...switches.state, paid: arr(Paid) },
	methods: { ...switches.methods, turn: method(obj({ service: Paid, on: bool() })) },
	ticks: {
		...switches.ticks,
		read: { ...switches.ticks.read, gives: ["disabled", "paid"] },
		pay: { label: messages.message("tickPay"), for: "people", gives: ["read", "turn"], atLeast: editor },
	},
});

export const SERVICES = ["exa", "parallel", "brave", "firecrawl"] as const;
export const Service = oneOf(...SERVICES);
export type Service = Static<typeof Service>;

// Kinds without a tick: nobody sees their things. Pi keeps the things of a kind that is gone, listed in Settings, and
// lets nobody remove a seeded one, so the two that SearchKind took the place of stay declared.
const unseen = { version: 2, input: obj({}), ticks: {} } as const;
export const OldLookupKind = searchPlugin.thing("lookup", unseen);
export const OldPaidKind = searchPlugin.thing("paid", unseen);
/** One in Pi: the thing that Pi's Secrets keep the keys for. */
export const KeysKind = searchPlugin.thing("keys", { ...unseen, seed: { name: "Web search keys", input: {} } });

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
