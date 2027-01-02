// From the data of commit 86ea47b, whose four kinds became one, to this version, and back.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as ctx, ManagedThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, Place, TEST_PLACES, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { KeyDesk, PaidCalls, SearchKind } from "../contract.ts";
import { offline } from "./offline.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const KEY = "test-key-0123456789-abcdef";
// biome-ignore lint/suspicious/noExplicitAny: things of the old contract and of this one, read side by side
type Any = any;
const ALL_LATER = ["code", "docs", "repo"];

it("leaves one entry, turns nothing on, keeps the keys and can go back", async (t) => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "search-upgrade-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const plugin = join(dir, "search-roam");
	const install = {
		old: () =>
			execFileSync("tar", ["-x", "-C", dir], {
				input: execFileSync("git", ["archive", "--prefix=search-roam/", "86ea47b"], { cwd: root }),
			}),
		now: () => {
			for (const name of readdirSync(root))
				if (/\.(tsx?|json|mjs)$/.test(name)) cpSync(join(root, name), join(plugin, name));
		},
	};
	install.old();
	cpSync(join(root, "node_modules"), join(plugin, "node_modules"), { recursive: true, verbatimSymlinks: true });
	const old = await import(pathToFileURL(join(plugin, "contract.ts")).href);

	const server = await testServer({ plugins: [plugin, TEST_PLACES] }, ctx);
	t.after(() => server.close(ctx));
	const me = await owner(server, ctx);
	const page = await server.client(me, ctx);
	const store = await thingsStore(server.host, ctx);
	const { pi } = store;
	const by = { kind: "person", person: me.person } as const;
	const place = (name: string) => store.makeWorkspace({ kind: Place.name, workspace: pi, name, input: {}, by }, ctx);
	const [team, other] = [await place("Team"), await place("Other")];
	const seeded = (kind: string) =>
		server.host.root(
			async (root) => until((await root.get(OneThing, { kind: kind as never })).thing, (id) => id !== "", root),
			ctx,
		);
	const make = (kind: unknown, workspace: string, input: unknown) =>
		server.host.root(async (root) => {
			const args = { workspace, name: "Here", input, by };
			return (await makeThing(await root.get(Things, {}), kind as never, args as never, root)).thing as string;
		}, ctx);
	/** What one reads or does with a thing as the owner. */
	const on = <A>(kind: { contract: never }, workspace: string, thing: string, act: (held: Any, root: never) => A) =>
		page.root(async (root) => act(await root.get(kind.contract, { workspace, thing } as never), root as never), ctx);
	/** The kinds of this plugin that Settings lists at a place. */
	const listed = (workspace: string) =>
		page.root(async (root) => {
			const { list } = await root.get(ManagedThingsList, { workspace, kind: "", from: "" } as never);
			const { rows } = await until(list, () => true, root);
			return rows.map(({ kind }) => String(kind)).filter((kind) => kind.startsWith("beowulf.search."));
		}, ctx);
	/** As Pi's update does; answers what failed. */
	const apply = async () =>
		(await server.apply(ctx)).steps.flatMap(({ hosts }) =>
			hosts.flatMap<unknown>((host) => (host.kind === "reloaded" ? host.report.failed : [host])),
		);
	const saved = () => page.root(async (root) => (await root.get(KeyDesk, {})).saved.value, ctx);
	const keyInPlace = await seeded("beowulf.search.keys");
	await seeded(FileVaultKind.name);
	await page.root(async (root) => (await root.get(KeyDesk, {})).save({ service: "brave", key: KEY }, root), ctx);

	// Global: one free tool off in each kind, and a paid service on. Team decides differently in all three.
	const global = await seeded("beowulf.search.tools");
	const lookup = await seeded("beowulf.search.lookup");
	const paid = await seeded("beowulf.search.paid");
	await on(old.SearchToolsKind, pi, global, (held, root) => held.switchTool({ tool: "read", on: false }, root));
	await on(old.LookupKind, pi, lookup, (held, root) => held.switchTool({ tool: "repo", on: false }, root));
	await on(old.PaidKind, pi, paid, (held, root) => held.turn({ service: "brave", on: true }, root));
	const teams = await make(old.SearchToolsKind, team, { disabled: ["search", "manage"] });
	await make(old.LookupKind, team, { disabled: ["code"] });
	await make(old.PaidKind, team, { on: ["crawl"] });
	// Other has switches of its own only in the kinds that went.
	await make(old.LookupKind, other, { disabled: ["docs"] });
	await make(old.PaidKind, other, { on: [] });
	assert.equal((await listed(pi)).length, 4);

	install.now();
	assert.deepEqual(await apply(), []);
	const state = (workspace: string, thing: string) =>
		on(SearchKind as never, workspace, thing, (held) => [held.disabled.value, held.paid.value]);
	for (const workspace of [pi, team, other])
		assert.deepEqual([...new Set(await listed(workspace))], ["beowulf.search.tools"]);
	assert.equal((await listed(pi)).length, 1);
	assert.deepEqual(await state(pi, global), [["read", ...ALL_LATER], []]);
	assert.deepEqual(await state(team, teams), [["search", ...ALL_LATER, "manage"], []]);
	assert.deepEqual(await state(other, global), [["read", ...ALL_LATER], []]);

	// The key needs no entering again: a person turns Brave on, and the key signs the request.
	assert.deepEqual(await saved(), ["brave"]);
	assert.equal(await seeded("beowulf.search.keys"), keyInPlace);
	await on(
		SearchKind as never,
		team,
		teams,
		(held, root) => withTicks(held as never, "pay" as never) && held.turn({ service: "brave", on: true }, root),
	);
	const party = { kind: "agent", session: team } as never;
	await store.setRole({ workspace: team, party, role: "editor", source: by, by }, ctx);
	const { calls } = offline(t, () => ({
		type: "application/json",
		status: 200,
		data: JSON.stringify({ type: "search", web: { results: [] } }),
	}));
	await server.host.root(
		async (root) =>
			(await root.get(PaidCalls, {})).search({ service: "brave", query: { query: "a", limit: 1 } }, root),
		ctx,
		{ principal: { kind: "worker", session: team } } as never,
	);
	assert.equal(JSON.stringify(calls).includes(KEY), true);

	// A project that gets switches of its own starts with what is paid off.
	const others = await make(SearchKind, other, { disabled: ["docs"] });
	assert.deepEqual(await state(other, others), [["docs"], []]);

	install.old();
	assert.deepEqual(await apply(), []);
	assert.equal((await listed(pi)).length, 4);
	const off = (kind: unknown, workspace: string, thing: string) =>
		on(kind as never, workspace, thing, (held) => held.disabled?.value ?? held.on.value);
	assert.deepEqual(await off(old.SearchToolsKind, pi, global), ["read"]);
	assert.deepEqual(await off(old.LookupKind, pi, lookup), ["repo"]);
	assert.deepEqual(await off(old.PaidKind, pi, paid), ["brave"]);
	assert.deepEqual(await saved(), ["brave"]);
});
