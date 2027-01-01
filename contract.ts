import type { IdOf } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { searchPlugin } from "./plugin.ts";

export const SEARCH_SWITCHES = ["search", "read"] as const;

export const SearchToolsKind = searchPlugin.thing("tools", toolSwitches(SEARCH_SWITCHES, "Web search"));

export type SearchToolsId = IdOf<typeof SearchToolsKind>;
