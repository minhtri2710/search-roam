import { BACKGROUND_CONTEXT as ctx, until } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { KeysKind } from "../contract.ts";

/** Pi makes its vault and the keys' place just after it started. */
export async function vaultReady(): Promise<string> {
	let thing = "";
	await caseServer().host.root(async (root) => {
		for (const kind of [FileVaultKind.name, KeysKind.name])
			thing = await until((await root.get(OneThing, { kind })).thing, (id) => id !== "", root);
	}, ctx);
	return thing;
}
