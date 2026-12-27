/*
 * The rule mails of `builtin:mail`: the invitation to a meeting and the agenda-lock notice. The rules engine hands a
 * run to this plugin through the `rule.action` event, at least once. A run queues one mail per recipient, keyed by
 * the rule run and the address, so a repeated event queues nothing new; the queued mails are sent after the commit.
 * The agenda of an invitation is the protocol's public text, so no internal part reaches a recipient.
 */
import * as v from "valibot";
import {
	INVITATION_ACTION,
	LOCK_NOTICE_ACTION,
	ruleMailConfig,
} from "./manifest.ts";
import { planRecipients } from "./recipients.ts";
import {
	dispatch,
	type MailDeps,
	type NewFile,
	type NewMail,
	type ProtocolsLike,
	queueMails,
	queueSend,
	reportFailures,
	SELF,
} from "./service.ts";
import {
	pickTemplate,
	renderTemplate,
	type TemplateVariables,
} from "./templates.ts";

/** The two rule mails. */
export type RuleMailKind = "invitation" | "lock-notice";

/** The kind of a rule action id, or `undefined` when the action is not one of this plugin's rule mails. */
export function ruleMailKindOf(actionId: string): RuleMailKind | undefined {
	if (actionId === INVITATION_ACTION) return "invitation";
	if (actionId === LOCK_NOTICE_ACTION) return "lock-notice";
	return undefined;
}

/** What a rule run gives its mail: the run, the protocol, its type and the rule's stored config. */
export type RuleMailRun = {
	kind: RuleMailKind;
	ruleRunId: string;
	protocolId: string;
	typeId: string;
	config: unknown;
};

/** The rule's config, checked against its schema. Throws for a config the schema refuses. */
export function parseRuleConfig(config: unknown) {
	return v.parse(ruleMailConfig, config);
}

/** The variables a rule mail's templates may use: the protocol, its type, the agenda and the recipient. */
function variablesOf(
	protocol: {
		id: string;
		slug: string;
		title?: string;
		date: { toString(): string };
	},
	typeName: string,
	agenda: string,
	address: string,
	locale: string,
): TemplateVariables {
	return {
		protocol: {
			id: protocol.id,
			slug: protocol.slug,
			title: protocol.title ?? "",
			date: protocol.date.toString(),
		},
		type: { name: typeName },
		access: "public",
		agenda,
		recipient: { address, locale },
	};
}

/**
 * The protocol of a rule mail, its type's name and its public agenda text. A type or a text that is not there reads as
 * empty, so the mail still goes out with what it has. `undefined` when the protocol is gone.
 */
async function contextOf(
	protocols: Pick<ProtocolsLike, "get" | "getType" | "readText">,
	protocolId: string,
) {
	const protocol = await protocols.get(protocolId);
	if (protocol === undefined) return undefined;
	const typeName = (await protocols.getType(protocol.typeId))?.name ?? "";
	const agenda =
		(await protocols.readText(protocol.id, { version: "public" })) ?? "";
	return { protocol, typeName, agenda };
}

/**
 * The ICS file of an invitation: the protocol's date and time as an event, when a calendar plugin runs. A lock
 * notice has none.
 */
async function invitationFiles(
	deps: MailDeps,
	kind: RuleMailKind,
	protocol: {
		id: string;
		date: Temporal.PlainDate | Temporal.PlainDateTime;
		title?: string;
	},
	typeName: string,
): Promise<NewFile[] | undefined> {
	if (kind !== "invitation") return undefined;
	const text = await deps.invitationIcs({
		id: protocol.id,
		title: protocol.title ?? typeName,
		date: protocol.date,
	});
	if (text === undefined) return undefined;
	return [
		{
			filename: "invitation.ics",
			contentType: "text/calendar",
			content: new TextEncoder().encode(text),
		},
	];
}

/**
 * Queues the mails of one rule run: one per recipient in the recipient's own language, and a log row for each
 * target that is left out. A run whose protocol is gone queues nothing.
 */
export async function queueRuleMails(
	deps: MailDeps,
	run: RuleMailRun,
): Promise<void> {
	const config = parseRuleConfig(run.config);
	const context = await contextOf(deps.protocols, run.protocolId);
	if (context === undefined) return;
	const { protocol, typeName, agenda } = context;
	const files = await invitationFiles(deps, run.kind, protocol, typeName);
	const plan = await planRecipients(
		config.recipients.map((recipient) => ({
			target: recipient.target,
			access: "public" as const,
		})),
		{
			people: deps.people(),
			types: deps.recipientTypes,
			protocol: { protocolId: protocol.id, typeId: run.typeId },
		},
	);

	const keyOf = (address: string) =>
		`rule:${run.ruleRunId}:${run.kind}:${address}`;
	const mails: NewMail[] = plan.omitted.map((omitted) => ({
		kind: "send",
		sender: SELF,
		state: "omitted",
		idempotencyKey: `rule:${run.ruleRunId}:${run.kind}:omitted:${omitted.target}`,
		to: omitted.target,
		subject: "",
		lastError: omitted.reason,
		protocolId: protocol.id,
		typeId: run.typeId,
	}));
	for (const recipient of plan.recipients) {
		// The config check requires a complete template when there are recipients, and the language fallback of
		// `pickTemplate` reaches it from every language, so the template is always found.
		const template = pickTemplate(config.templates, recipient.locale)!;
		const variables = variablesOf(
			protocol,
			typeName,
			agenda,
			recipient.address,
			template.locale,
		);
		mails.push({
			kind: "send",
			sender: SELF,
			state: "queued",
			idempotencyKey: keyOf(recipient.address),
			to: recipient.address,
			subject: (await renderTemplate(template.subject, variables)).trim(),
			text: await renderTemplate(template.body, variables),
			locale: template.locale,
			access: "public",
			protocolId: protocol.id,
			typeId: run.typeId,
			...(files === undefined ? {} : { files }),
		});
	}
	await dispatch(deps, await queueMails(deps, mails));
	reportFailures(plan);
}

/** A rule mail rendered for one language, for the preview. */
export type RenderedRuleMail = {
	locale: string;
	subject: string;
	body: string;
};

/**
 * Renders a rule mail for a protocol in one language, from the config as the editor holds it (not necessarily
 * stored). `undefined` when there is no complete template, or the protocol is not found.
 */
export async function previewRuleMail(
	deps: { protocols: Pick<ProtocolsLike, "get" | "getType" | "readText"> },
	input: { protocolId: string; locale: string; config: unknown },
): Promise<RenderedRuleMail | undefined> {
	const config = parseRuleConfig(input.config);
	const template = pickTemplate(config.templates, input.locale);
	if (template === undefined) return undefined;
	const context = await contextOf(deps.protocols, input.protocolId);
	if (context === undefined) return undefined;
	const { protocol, typeName, agenda } = context;
	const variables = variablesOf(
		protocol,
		typeName,
		agenda,
		"",
		template.locale,
	);
	return {
		locale: template.locale,
		subject: (await renderTemplate(template.subject, variables)).trim(),
		body: await renderTemplate(template.body, variables),
	};
}

/**
 * Sends a rendered rule mail to one address as a test: a row in the log, keyed by a new key, so each test is one
 * mail. Returns the row, or `undefined` when there is nothing to send.
 */
export async function testRuleMail(
	deps: MailDeps,
	input: {
		protocolId: string;
		locale: string;
		config: unknown;
		to: string;
		requestedBy: string;
	},
): Promise<{ deliveryId: string; state: string } | undefined> {
	const rendered = await previewRuleMail(deps, input);
	if (rendered === undefined) return undefined;
	const queued = await queueSend(deps, {
		kind: "test",
		sender: SELF,
		idempotencyKey: `test-rule:${deps.newId()}`,
		to: input.to,
		subject: rendered.subject,
		text: rendered.body,
		locale: rendered.locale,
		requestedBy: input.requestedBy,
	});
	return { deliveryId: queued.deliveryId, state: queued.state };
}
