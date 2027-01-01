import { arr, defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	KeysKind,
	LOOKUP_SWITCHES,
	LookupKind,
	PAID,
	Paid,
	PaidKind,
	SEARCH_SWITCHES,
	SearchToolsKind,
} from "./contract.ts";
import { serveKeys } from "./keys.ts";
import { searchPlugin } from "./plugin.ts";

const SearchSwitches = searchPlugin.thingValue(SearchToolsKind, "switches", switchesValue(SEARCH_SWITCHES));
const LookupSwitches = searchPlugin.thingValue(LookupKind, "lookup-switches", switchesValue(LOOKUP_SWITCHES));
const PaidOn = searchPlugin.thingValue(PaidKind, "on", { version: 1, schema: arr(Paid), empty: [] });

export default defineFacet((host) => {
	serveToolSwitches(host, SearchToolsKind, SEARCH_SWITCHES, SearchSwitches);
	serveToolSwitches(host, LookupKind, LOOKUP_SWITCHES, LookupSwitches);
	thingServer(host, PaidKind, {
		values: [PaidOn],
		implement: ({ thing, self }) => {
			const kept = PaidOn.at(self, thing);
			return {
				on: () => kept.value,
				turn: async ({ service, on }, ctx) => {
					await kept.update((now) => PAID.filter((one) => (one === service ? on : now.includes(one))), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await PaidOn.start(
				thing,
				PAID.filter((one) => input.on.includes(one)),
				ctx,
			);
		},
	});
	thingServer(host, KeysKind, { implement: () => ({}) });
	serveKeys(host);
});
