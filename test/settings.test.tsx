// What the one page of Web search has, in a real browser on a real server.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { type ThingSettingsProps, useThing } from "@earendil-works/pi-roam/v1/web";
import { SearchKind } from "../contract.ts";
import { MoreSettings } from "../settings.tsx";
import { adminOfPi, searchReady } from "./vault.node.ts";

const PROPS = { kept: null, readOnly: false, route: { value: undefined, inner: [], go: () => {}, replace: () => {} } };
const KEY = "test-key-0123456789";

function More({ thing, workspace }: { thing: IdOf<typeof SearchKind>; workspace: WorkspaceId }) {
	const hold = useThing(SearchKind, workspace, thing, []);
	const props = { ...PROPS, held: hold.kind === "ready" && hold.held, thing, workspace };
	return hold.kind === "ready" ? <MoreSettings {...(props as unknown as ThingSettingsProps)} /> : null;
}

it("starts with everything paid off, says what it costs and turns on one alone", async () => {
	const page = await componentPage({ as: "editor" });
	const thing = await page.make(SearchKind, { input: { disabled: [] } });
	page.render(<More thing={thing} workspace={page.team} />);
	const brave = await page.screen.findByRole("switch", { name: /Brave/ });
	await page.loaded();
	const states = () => page.screen.getAllByRole("switch").map((one: HTMLElement) => one.getAttribute("aria-checked"));
	assert.deepEqual(states(), Array(5).fill("false"));
	await page.screen.findByText(/are off until you turn them on/);
	await page.user.click(brave);
	await page.screen.findByRole("switch", { name: /Brave/, checked: true });
	assert.deepEqual(states(), ["false", "false", "true", "false", "false"]);
});
it("shows who is no owner of this Pi nothing of the keys", async () => {
	const page = await componentPage({ as: "editor" });
	const thing = (await searchReady()) as IdOf<typeof SearchKind>;
	await adminOfPi(page.person);
	page.render(<More thing={thing} workspace={page.pi} />);
	await page.screen.findByText("Paid services");
	await page.loaded();
	assert.equal(page.screen.queryByText("Keys"), null);
	assert.equal(page.screen.queryByText("Enter key"), null);
});
it("takes an owner's key and never shows it again", async () => {
	const page = await componentPage({ as: "owner" });
	const thing = (await searchReady()) as IdOf<typeof SearchKind>;
	page.render(<More thing={thing} workspace={page.pi} />);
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
