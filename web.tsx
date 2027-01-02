import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { SearchKind, TOOLS } from "./contract.ts";
import { messages } from "./messages.ts";
import { MoreSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, SearchKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: SearchIcon,
		switches: TOOLS,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			search: {
				heading: messages.message("webTitle"),
				label: messages.message("toolSearch"),
				line: messages.message("toolSearchLine"),
			},
			read: { label: messages.message("toolRead"), line: messages.message("toolReadLine") },
			code: {
				heading: messages.message("lookupTitle"),
				label: messages.message("toolCode"),
				line: messages.message("toolCodeLine"),
			},
			docs: { label: messages.message("toolDocs"), line: messages.message("toolDocsLine") },
			repo: { label: messages.message("toolRepo"), line: messages.message("toolRepoLine") },
		},
		more: MoreSettings,
	});
});
