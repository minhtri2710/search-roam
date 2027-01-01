import { searchPlugin } from "./plugin.ts";
export const messages = searchPlugin.messages({
	en: {
		kindTitle: "Web search",
		toolsNote: "Queries go to Exa. Page requests go directly to websites.",
		toolsHidden: "Web tools are disabled here.",
		toolWebsearch: "Search the web",
		toolWebFetch: "Read a web page",
	},
});
