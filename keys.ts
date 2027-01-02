// The keys on the server: each in Pi's Secrets under an opaque token, read for the one request it signs. Only Pi's
// owners enter them (KeyDesk); a session's worker asks for a request and never sees a key (PaidCalls).
import {
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	idOf,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, OneThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { KeyDesk, KeysKind, type Paid, PaidCalls, SERVICES, SearchKind, Service } from "./contract.ts";
import { messages } from "./messages.ts";
import { WebError } from "./network.ts";
import { crawl, KEY_NAMES, scrape, searchPaid } from "./paid.ts";
import { searchPlugin } from "./plugin.ts";
import { ServiceError } from "./services.ts";

type Call = Ctx<PiRoamPrincipal>;

const Keys = searchPlugin.table("keys", {
	version: 1,
	columns: { service: str(), token: str() },
	key: ["service"],
});
const Key = obj({ service: Service, token: str() });
/** Which service has a key, and its token in Secrets. Server code of this plugin only: it checks no caller. */
const KeyStore = searchPlugin.local("key-store", {
	version: 1,
	params: {},
	members: { keys: queries(Key, { all: obj({}) }), put: method(Key), drop: method(obj({ service: Service })) },
});

const allKeys = async (root: Call) =>
	(await (await root.get(KeyStore, {})).keys.all.page({}, SERVICES.length, root)).items;

async function keysThing(root: Call) {
	const thing = (await root.get(OneThing, { kind: KeysKind.name })).thing.value;
	if (thing === "") throw new WebError("The place for keys is not ready yet: try again in a moment.");
	return thing;
}

/** Drops every secret but those of `rows`. */
async function keepOnly(rows: readonly { token: string }[], root: Call) {
	const tokens = rows.map(({ token }) => token);
	await (await root.get(Secrets, {})).keepOnly({ thing: await keysThing(root), tokens }, root);
}

/** Runs `act` with the key of `service`; only the plugin's own words come back of a failure. */
async function withKey<A>(service: Service, root: Call, act: (key: string) => Promise<A>) {
	try {
		const row = (await allKeys(root)).find((one) => one.service === service);
		if (row === undefined)
			throw new ServiceError(
				`No ${KEY_NAMES[service]} key is saved. An owner of this Pi enters it in Settings > Things > Web search.`,
			);
		const binding = { thing: await keysThing(root), token: row.token };
		const key = await withSecret(
			await root.get(Secrets, {}),
			binding,
			(bytes) => new TextDecoder().decode(bytes),
			root,
		).catch(() => {
			root.abortSignal?.throwIfAborted();
			throw new ServiceError(`The ${KEY_NAMES[service]} key could not be used: it may have to be entered again.`);
		});
		return await act(key);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		if (error instanceof WebError) return { problem: error.message, broken: error instanceof ServiceError };
		return { problem: `${KEY_NAMES[service]} could not be asked: something failed on the way.`, broken: false };
	}
}

export function serveKeys(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KeyStore, (_params, self) => {
		const keys = self.table(Keys);
		return {
			keys: self.queries(
				keys,
				{ map: ({ service, token }) => ({ service: service as Service, token }), reads: ["service", "token"] },
				{ all: (_args: Record<never, never>) => query(Keys) },
			),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(keys, row);
					return null;
				}, ctx),
			drop: ({ service }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(keys, { service })) !== undefined) tx.delete(keys, { service });
					return null;
				}, ctx),
		};
	});
	// One change of the keys after the other: each drops the secrets that no row names, also one just put.
	let last: Promise<unknown> = Promise.resolve();
	// Not cancelled midway, which would leave a secret that no row names.
	const inTurn = <A>(change: () => Promise<A>): Promise<A> => {
		const mine = last.then(change, change);
		last = mine.catch(() => {});
		return mine;
	};
	// Untraced: a key is an argument here.
	host.serve(
		KeyDesk,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const rows = self.liveQuery(self.get(KeyStore, {}).keys.all, {}, { first: SERVICES.length });
			return {
				saved: self.derive([rows], ([now]) =>
					SERVICES.filter((one) => now.rows.some((row) => row.service === one)),
				),
				save: async ({ service, key }) => {
					const typed = key.trim();
					// It goes into a header: printable characters without spaces.
					if (!/^[\x21-\x7e]{8,500}$/.test(typed))
						throw invalid("args", "search: this is not a key", { message: messages.message("notAKey") });
					return inTurn(() =>
						runtime.value.host.root(async (root) => {
							const thing = await keysThing(root);
							const value = new TextEncoder().encode(typed);
							const token = await (await root.get(Secrets, {})).put({ thing, value }, root);
							try {
								await (await root.get(KeyStore, {})).put({ service, token }, root);
							} finally {
								await keepOnly(await allKeys(root), root);
							}
							return null;
						}, BACKGROUND_CONTEXT),
					);
				},
				// The secret first: should it fail, the key is still listed, to be removed again.
				remove: ({ service }) =>
					inTurn(() =>
						runtime.value.host.root(async (root) => {
							await keepOnly(
								(await allKeys(root)).filter((row) => row.service !== service),
								root,
							);
							await (await root.get(KeyStore, {})).drop({ service }, root);
							return null;
						}, BACKGROUND_CONTEXT),
					),
			};
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		PaidCalls,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			// The worker asks its switch already; the key's own side checks it again, for the session that calls.
			const pay = <A>(
				paid: Paid,
				service: Service,
				ctx: Call,
				act: (key: string, signal?: AbortSignal) => Promise<A>,
			) =>
				runtime.value.host.root(async (root) => {
					if (!(await turnedOn(principal, root)).includes(paid))
						return {
							problem: `${paid} is off here: a person turns it on in the Web search settings.`,
							broken: false,
						};
					return withKey(service, root, (key) => act(key, root.abortSignal));
				}, ctx);
			return {
				search: ({ service, query }, ctx) =>
					pay(service, service, ctx, (key, signal) => searchPaid(service, query, key, signal)),
				scrape: ({ url }, ctx) => pay("scrape", "firecrawl", ctx, (key, signal) => scrape(url, key, signal)),
				crawl: (args, ctx) => pay("crawl", "firecrawl", ctx, (key, signal) => crawl(args, key, signal)),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({}) : deny("search: a session's worker asks this")),
		},
	);
}

/** What is turned on for the agents of the session `principal` works for: the nearest switches decide. */
async function turnedOn(principal: PiRoamPrincipal, root: Call): Promise<readonly Paid[]> {
	if (principal.kind !== "worker") return [];
	const workspace = principal.session as unknown as WorkspaceId;
	const { list } = await root.get(ThingsList, { workspace, kind: SearchKind.name, from: "" });
	const row = (await until(list, () => true, root)).rows.findLast(({ hidden }) => !hidden);
	const thing = row && idOf(SearchKind, row);
	if (!thing) return [];
	const asked = { workspace, thing, callerKey: callerKey(principal) };
	const answer = await (await root.get(Things, {})).answerOf(asked, root);
	if (!answer?.ticks.includes("use")) return [];
	return withTicks(await root.get(SearchKind.contract, { workspace, thing }), "read")?.paid.value ?? [];
}
