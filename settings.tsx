// What the page has beside the switches of the free tools: the paid services and the keys.
import { Button, ControlAndLabel, Input, Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ConfirmSheet,
	ErrorLine,
	type Held,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useMe,
	useMessages,
	useSheet,
	useWatch,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { KeyDesk, PAID, SERVICES, type SearchKind, type Service } from "./contract.ts";
import { messages } from "./messages.ts";

const PAID_WORDS = {
	exa: ["paidExa", "paidExaLine"],
	parallel: ["paidParallel", "paidParallelLine"],
	brave: ["paidBrave", "paidBraveLine"],
	scrape: ["paidScrape", "paidScrapeLine"],
	crawl: ["paidCrawl", "paidCrawlLine"],
} as const;
const NAMES: Record<Service, string> = { exa: "Exa", parallel: "Parallel", brave: "Brave", firecrawl: "Firecrawl" };

/** What the one page has below the free tools: what is paid, and the keys at Global for Pi's owners. */
export function MoreSettings(props: ThingSettingsProps) {
	// The page's `more` is typed for every kind: this one is drawn for SearchKind alone.
	const { held, readOnly, workspace } = props as unknown as ThingSettingsProps<typeof SearchKind>;
	return (
		<>
			<PaidSettings held={held} readOnly={readOnly} />
			<KeysSettings readOnly={readOnly} workspace={workspace} />
		</>
	);
}

function PaidSettings({ held, readOnly }: Pick<ThingSettingsProps<typeof SearchKind>, "held" | "readOnly">) {
	const { t } = useMessages(messages);
	const on = useWatch(held.can.read?.paid);
	const action = useAction(held);
	const pay = readOnly || action.pending ? undefined : held.can.pay;
	if (on === undefined) return null;
	return (
		<Stack gap="xxSmall">
			<RowHeading>{t("paidTitle")}</RowHeading>
			<RowNote>{t("paidNote")}</RowNote>
			<RowList data={{ "data-search-paid": "" }}>
				{PAID.map((service) => {
					const [label, line] = PAID_WORDS[service];
					return (
						<SwitchRow
							checked={on.includes(service)}
							description={t(line)}
							key={service}
							label={t(label)}
							onChange={pay && ((to) => void action.run((ctx) => pay.turn({ service, on: to }, ctx)))}
						/>
					);
				})}
			</RowList>
			<ErrorLine text={action.error} />
		</Stack>
	);
}

const INFO = ["info"] as const;
const SAVED = ["saved"] as const;
/** The keys, at Global for Pi's owners alone. What is typed goes to the server and is never read back. */
function KeysSettings({ readOnly, workspace }: Pick<ThingSettingsProps, "readOnly" | "workspace">) {
	const me = useMe();
	const place = useWorkspace(workspace, INFO);
	const global = place.kind === "ready" && place.held.data.info.parent === null;
	return global && me?.kind === "person" && me.owner ? <OwnersKeys readOnly={readOnly} /> : null;
}
function OwnersKeys({ readOnly }: { readonly readOnly: boolean }) {
	const hold = useHeld(KeyDesk, {}, SAVED);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return hold.kind === "ready" ? <KeyRows held={hold.held} readOnly={readOnly} /> : null;
}
function KeyRows({
	held,
	readOnly,
}: {
	readonly held: Held<typeof KeyDesk, typeof SAVED>;
	readonly readOnly: boolean;
}) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const { saved } = held.data;
	return (
		<Stack align="stretch" gap="small">
			<RowHeading>{t("keysTitle")}</RowHeading>
			<RowNote>{t("keysNote")}</RowNote>
			{SERVICES.map((service) => {
				const has = saved.includes(service);
				return (
					<div key={service}>
						<RowList>
							<ValueRow label={NAMES[service]} value={t(has ? "keySaved" : "keyNone")} />
							{readOnly ? null : (
								<ActionRow
									label={t(has ? "keyReplace" : "keyEnter")}
									onChoose={() => sheet.open(`enter-${service}`)}
								/>
							)}
							{readOnly || !has ? null : (
								<ActionRow label={t("keyRemove")} onChoose={() => sheet.open(`remove-${service}`)} />
							)}
						</RowList>
						{sheet.isOpen(`enter-${service}`) ? (
							<KeyForm held={held} onClose={sheet.close} service={service} />
						) : null}
						{sheet.isOpen(`remove-${service}`) ? (
							<ConfirmSheet
								act={t("keyRemove")}
								onClose={sheet.close}
								onConfirm={(ctx) => held.plain.remove({ service }, ctx)}
								text={t("keyRemoveText")}
								title={`${NAMES[service]}: ${t("keyRemove")}`}
							/>
						) : null}
					</div>
				);
			})}
		</Stack>
	);
}
function KeyForm({
	held,
	service,
	onClose,
}: {
	readonly held: Held<typeof KeyDesk, typeof SAVED>;
	readonly service: Service;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [key, setKey] = useState("");
	return (
		<SheetFrame onClose={onClose} title={`${NAMES[service]}: ${t("keyEnter")}`}>
			<form
				onSubmit={async (event) => {
					event.preventDefault();
					const done = await action.run((ctx) => held.plain.save({ service, key }, ctx));
					if (done.kind === "done") onClose();
				}}
			>
				<Stack align="stretch" gap="medium">
					<ControlAndLabel label={t("keyLabel")}>
						<Input autoComplete="off" onValueChange={setKey} required type="password" value={key} />
					</ControlAndLabel>
					<ErrorLine text={action.error} />
					<Stack direction="row" gap="small">
						<Button disabled={action.pending} hierarchy="tertiary" onClick={onClose} type="button">
							{t("cancel")}
						</Button>
						<Button hierarchy="primary" pending={action.pending} type="submit">
							{t("save")}
						</Button>
					</Stack>
				</Stack>
			</form>
		</SheetFrame>
	);
}
