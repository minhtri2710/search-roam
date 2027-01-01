import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, SearchIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { KeysKind, LOOKUP_SWITCHES, LookupKind, PaidKind, SEARCH_SWITCHES, SearchToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { KeysSettings, PaidMake, PaidSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, SearchToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: SearchIcon,
		switches: SEARCH_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			search: { label: messages.message("toolSearch") },
			read: { label: messages.message("toolRead") },
		},
	});
	switchesPage(self, LookupKind, {
		makeRow: CheckRow,
		title: messages.message("lookupTitle"),
		icon: SearchIcon,
		switches: LOOKUP_SWITCHES,
		note: messages.message("lookupNote"),
		hiddenLine: messages.message("lookupHidden"),
		labels: {
			code: { label: messages.message("toolCode") },
			docs: { label: messages.message("toolDocs") },
			repo: { label: messages.message("toolRepo") },
		},
	});
	thingPage(self, PaidKind, {
		title: messages.message("paidTitle"),
		icon: SearchIcon,
		views: [],
		configuration: true,
		make: { component: PaidMake },
		settings: { component: PaidSettings },
		hiddenLine: messages.message("paidHidden"),
	});
	thingPage(self, KeysKind, {
		title: messages.message("keysTitle"),
		icon: SearchIcon,
		views: [],
		configuration: true,
		settings: { component: KeysSettings },
	});
});
