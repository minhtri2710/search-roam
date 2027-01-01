// The page of the paid switches and of the keys.
import { Button, ControlAndLabel, Input, Stack } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckRow,
	ConfirmSheet,
	ErrorLine,
	type Held,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useMakeState,
	useMe,
	useMessages,
	useOverriddenStart,
	useSheet,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { KeyDesk, type KeysKind, PAID, type Paid, PaidKind, SERVICES, type Service } from "./contract.ts";
import { messages } from "./messages.ts";

const PAID_WORDS = {
	exa: ["paidExa", "paidExaLine"],
	parallel: ["paidParallel", "paidParallelLine"],
	brave: ["paidBrave", "paidBraveLine"],
	scrape: ["paidScrape", "paidScrapeLine"],
	crawl: ["paidCrawl", "paidCrawlLine"],
} as const;
const NAMES: Record<Service, string> = { exa: "Exa", parallel: "Parallel", brave: "Brave", firecrawl: "Firecrawl" };
const turned = (on: readonly Paid[], service: Paid, to: boolean) =>
	PAID.filter((one) => (one === service ? to : on.includes(one)));

function PaidRows({
	on,
	row: Row,
	turn,
}: {
	readonly on: readonly Paid[];
	readonly row: typeof CheckRow;
	readonly turn: ((service: Paid, to: boolean) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowNote>{t("paidNote")}</RowNote>
			<RowList data={{ "data-search-paid": "" }}>
				{PAID.map((service) => {
					const [label, line] = PAID_WORDS[service];
					return (
						<Row
							checked={on.includes(service)}
							description={t(line)}
							key={service}
							label={t(label)}
							onChange={turn && ((to) => turn(service, to))}
						/>
					);
				})}
			</RowList>
		</>
	);
}

export function PaidSettings({ held, readOnly }: ThingSettingsProps<typeof PaidKind>) {
	const on = useWatch(held.can.read?.on);
	const action = useAction(held);
	const edit = readOnly || action.pending ? undefined : held.can.edit;
	if (on === undefined) return null;
	return (
		<Stack gap="xxSmall">
			<PaidRows
				on={on}
				row={SwitchRow}
				turn={edit && ((service, to) => void action.run((ctx) => edit.turn({ service, on: to }, ctx)))}
			/>
			<ErrorLine text={action.error} />
		</Stack>
	);
}

type PaidProps = MakeProps<{ on: Paid[] }>;
const ON = ["on"] as const;
const NONE: readonly Paid[] = [];
export function PaidMake({ overrides, ...props }: PaidProps) {
	return overrides === undefined ? <PaidForm {...props} start={NONE} /> : <PaidFrom {...props} thing={overrides} />;
}
function PaidFrom({ thing, ...props }: PaidProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(PaidKind, props.workspace, thing, ON, (data) => data.on, NONE);
	return start === undefined ? null : <PaidForm {...props} start={start} />;
}
function PaidForm({ blocked, onState, prefill, start }: PaidProps & { readonly start: readonly Paid[] }) {
	const [on, setOn] = useState<readonly Paid[]>(prefill?.on ?? start);
	useMakeState(onState, () => ({ kind: "ready", input: { on: [...on] } }), [on]);
	return (
		<PaidRows on={on} row={CheckRow} turn={blocked ? undefined : (service, to) => setOn(turned(on, service, to))} />
	);
}

const SAVED = ["saved"] as const;
/** The keys, for Pi's owners alone. What is typed goes to the server and is never read back. */
export function KeysSettings({ readOnly }: ThingSettingsProps<typeof KeysKind>) {
	const { t } = useMessages(messages);
	const me = useMe();
	if (me === undefined) return null;
	return me.kind === "person" && me.owner ? <OwnersKeys readOnly={readOnly} /> : <RowNote>{t("keysOwner")}</RowNote>;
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
			<RowNote>{t("keysNote")}</RowNote>
			{SERVICES.map((service) => {
				const has = saved.includes(service);
				return (
					<div key={service}>
						<RowHeading>{NAMES[service]}</RowHeading>
						<RowList>
							<ValueRow label={t("keyLabel")} value={t(has ? "keySaved" : "keyNone")} />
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
