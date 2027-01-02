import { BACKGROUND_CONTEXT as ctx, type PersonId, until } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { caseServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { KeysKind, SearchKind } from "../contract.ts";

/** Pi makes its vault, the keys' place and the switches at Global just after it started. */
export async function searchReady(): Promise<string> {
	let thing = "";
	await caseServer().host.root(async (root) => {
		for (const kind of [FileVaultKind.name, KeysKind.name, SearchKind.name])
			thing = await until((await root.get(OneThing, { kind })).thing, (id) => id !== "", root);
	}, ctx);
	return thing;
}

/** As much as a person who is no owner may have at Global. */
export async function adminOfPi(person: PersonId): Promise<void> {
	const store = await thingsStore(caseServer().host, ctx);
	const by = { kind: "plugin", plugin: "beowulf.search" } as never;
	const party = { kind: "person", person } as const;
	await store.setRole({ workspace: store.pi, party, role: "admin", source: by, by }, ctx);
}
