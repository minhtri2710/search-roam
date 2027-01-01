// The paid switches and the keys in a page of a real browser, on a real server.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { KeysKind, PaidKind } from "../contract.ts";
import { KeysSettings, PaidSettings } from "../settings.tsx";
import { vaultReady } from "./vault.node.ts";

const PROPS = { kept: null, readOnly: false, route: { value: undefined, inner: [], go: () => {}, replace: () => {} } };
const KEY = "test-key-0123456789";

function Paid({ thing, workspace }: { thing: IdOf<typeof PaidKind>; workspace: WorkspaceId }) {
	const hold = useThing(PaidKind, workspace, thing, ["on"]);
	return hold.kind === "ready" ? (
		<PaidSettings {...PROPS} held={hold.held} thing={thing} workspace={workspace} />
	) : null;
}
function Keys({ thing, workspace }: { thing: IdOf<typeof KeysKind>; workspace: WorkspaceId }) {
	const hold = useThing(KeysKind, workspace, thing, []);
	return hold.kind === "ready" ? (
		<KeysSettings {...PROPS} held={hold.held} thing={thing} workspace={workspace} />
	) : null;
}

it("starts with everything paid off, says what it costs and turns on one alone", async () => {
	const page = await componentPage({ as: "editor" });
	const thing = await page.make(PaidKind, { input: { on: [] } });
	page.render(<Paid thing={thing} workspace={page.team} />);
	const brave = await page.screen.findByRole("switch", { name: /Brave/ });
	await page.loaded();
	const states = () => page.screen.getAllByRole("switch").map((one: HTMLElement) => one.getAttribute("aria-checked"));
	assert.deepEqual(states(), Array(5).fill("false"));
	await page.screen.findByText(/are off until you turn them on/);
	await page.user.click(brave);
	await page.screen.findByRole("switch", { name: /Brave/, checked: true });
	assert.deepEqual(states(), ["false", "false", "true", "false", "false"]);
});
it("takes an owner's key and never shows it again", async () => {
	const page = await componentPage({ as: "owner" });
	const thing = (await vaultReady()) as IdOf<typeof KeysKind>;
	page.render(<Keys thing={thing} workspace={page.pi} />);
	await page.screen.findAllByText("No key");
	await page.loaded();
	await page.user.click(page.screen.getAllByText("Enter key")[2]);
	const input = (await page.screen.findByLabelText("API key")) as HTMLInputElement;
	assert.equal(input.type, "password");
	await page.user.type(input, KEY);
	await page.user.click(page.screen.getByRole("button", { name: "Save" }));
	await page.screen.findByText("Key saved");
	await page.loaded();
	assert.equal(document.documentElement.innerHTML.includes(KEY), false);
	await page.user.click(page.screen.getByText("Remove key"));
	await page.user.click(await page.screen.findByRole("button", { name: "Remove key" }));
	await page.loaded();
	assert.equal(page.screen.queryByText("Key saved"), null);
});
