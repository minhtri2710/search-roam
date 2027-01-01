import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SEARCH_SWITCHES, SearchToolsKind } from "./contract.ts";
import { searchPlugin } from "./plugin.ts";

const SearchSwitches = searchPlugin.thingValue(SearchToolsKind, "switches", switchesValue(SEARCH_SWITCHES));

export default defineFacet((host) => {
	serveToolSwitches(host, SearchToolsKind, SEARCH_SWITCHES, SearchSwitches);
});
