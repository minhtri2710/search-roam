// Which service answers a web search. Exa without a key is the start; a paid one is asked only while a person has it
// turned on, and a fallback only after the one before it is out of allowance or failed, never for finding nothing.
import type { Found, Paid, Query } from "./contract.ts";
import { WebError } from "./network.ts";
import { ServiceError, searchExa } from "./services.ts";

type Service = "exa" | "parallel" | "brave";
type PaidAnswer = { results: Found[]; cost?: string } | { problem: string; broken: boolean };
const NAMES = { exa: "Exa", parallel: "Parallel", brave: "Brave" };

export async function searchWeb(
	query: Query,
	isOn: (service: Paid) => boolean,
	call: (service: Service) => Promise<PaidAnswer>,
	signal?: AbortSignal,
) {
	const notes: string[] = [];
	const paid = async (service: Service) => {
		const answer = await call(service);
		if (!("problem" in answer)) {
			if (service === "parallel" && query.before)
				notes.push("Parallel can't filter by a last day: before was left out.");
			const { results, cost } = answer;
			const by = `${NAMES[service]}, billed to the saved key`;
			return { service: by, ...(cost && { cost }), ...(notes.length && { notes }), results };
		}
		if (!answer.broken) throw new WebError(answer.problem);
		notes.push(answer.problem);
		return undefined;
	};
	if (query.deep) {
		if (!isOn("exa"))
			throw new WebError(
				"deep needs an Exa key that is turned on: a person does so in the Web search settings. Search without deep.",
			);
		const answer = await paid("exa");
		if (answer === undefined) throw new WebError(notes.join(" "));
		return answer;
	}
	if (isOn("exa")) {
		const answer = await paid("exa");
		if (answer !== undefined) return answer;
	}
	try {
		const results = await searchExa(query, signal);
		return { service: "Exa, without a key", ...(notes.length && { notes }), results };
	} catch (error) {
		if (!(error instanceof ServiceError)) throw error;
		notes.push(error.message);
	}
	for (const service of ["parallel", "brave"] as const) {
		if (!isOn(service)) continue;
		const answer = await paid(service);
		if (answer !== undefined) return answer;
	}
	const off = (["parallel", "brave"] as const).filter((service) => !isOn(service)).map((service) => NAMES[service]);
	if (off.length)
		notes.push(`${off.join(" and ")} could answer instead once a person turns this on in the Web search settings.`);
	throw new WebError(notes.join(" "));
}
