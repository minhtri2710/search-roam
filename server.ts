import { arr, defineFacet, oneOf } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { KeysKind, OldLookupKind, OldPaidKind, PAID, SearchKind, TOOLS } from "./contract.ts";
import { serveKeys } from "./keys.ts";
import { searchPlugin } from "./plugin.ts";

// Two values, so that the first stays as versions 0.1.0 and 0.2.0 wrote it and can read it again. What came later is
// stored as what is on: a thing made before has none of it, so nothing that was off turns on by itself.
const FIRST = ["search", "read"] as const;
const LATER = ["code", "docs", "repo"] as const;
const Off = searchPlugin.thingValue(SearchKind, "switches", switchesValue(FIRST));
const On = searchPlugin.thingValue(SearchKind, "turned-on", {
	version: 1,
	schema: arr(oneOf(...LATER, ...PAID)),
	empty: [],
});
const isLater = (name: string) => LATER.some((one) => one === name);
const turned = <N extends string>(names: readonly N[], name: N, to: boolean) => [
	...names.filter((one) => one !== name),
	...(to ? [name] : []),
];

export default defineFacet((host) => {
	thingServer(host, SearchKind, {
		values: [Off, On],
		implement: ({ thing, self }) => {
			const off = Off.at(self, thing);
			const on = On.at(self, thing);
			const disabled = () =>
				[...TOOLS, "manage" as const].filter((name) =>
					isLater(name) ? !on.value.value.some((one) => one === name) : off.value.value.includes(name),
				);
			return {
				disabled: () => self.derive([off.value, on.value], disabled),
				paid: () => self.derive([on.value], ([now]) => PAID.filter((one) => now.includes(one))),
				switchTool: async ({ tool, on: to }, ctx) => {
					if (tool === "code" || tool === "docs" || tool === "repo")
						await on.update((now) => turned(now, tool, to), ctx);
					else await off.update((now) => turned(now, tool, !to), ctx);
					return disabled();
				},
				turn: async ({ service, on: to }, ctx) => {
					await on.update((now) => turned(now, service, to), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input: { disabled } }, ctx) => {
			await Off.start(
				thing,
				disabled.filter((name) => !isLater(name)),
				ctx,
			);
			await On.start(
				thing,
				LATER.filter((name) => !disabled.includes(name)),
				ctx,
			);
		},
	});
	thingServer(host, OldLookupKind, { implement: () => ({}) });
	thingServer(host, OldPaidKind, { implement: () => ({}) });
	thingServer(host, KeysKind, { implement: () => ({}) });
	serveKeys(host);
});
