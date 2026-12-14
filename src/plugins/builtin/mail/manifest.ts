import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import {
	ACCESS_LEVELS,
	MAX_RETENTION_DAYS,
	MAX_SENDS_PER_MINUTE,
	SECURITY_MODES,
} from "./types.ts";

/** The SMTP server the instance sends through (a secret password, never returned to a browser). */
export const smtpSettings = v.object({
	host: v.pipe(
		v.optional(v.pipe(v.string(), v.trim(), v.maxLength(255)), ""),
		v.title("plugin_builtin_mail_setting_smtp_host"),
	),
	port: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
			587,
		),
		v.title("plugin_builtin_mail_setting_smtp_port"),
	),
	security: v.pipe(
		v.optional(v.picklist(SECURITY_MODES), "starttls"),
		v.title("plugin_builtin_mail_setting_smtp_security"),
	),
	user: v.pipe(
		v.optional(v.pipe(v.string(), v.trim(), v.maxLength(320)), ""),
		v.title("plugin_builtin_mail_setting_smtp_user"),
	),
	password: v.pipe(
		v.optional(v.pipe(v.string(), v.maxLength(500)), ""),
		v.metadata({ secret: true }),
		v.title("plugin_builtin_mail_setting_smtp_password"),
	),
	from: v.pipe(
		v.optional(v.pipe(v.string(), v.trim(), v.maxLength(320)), ""),
		v.title("plugin_builtin_mail_setting_smtp_from"),
	),
});

/** The global settings: the SMTP server, the send limit and the delivery log's retention. */
export const globalSettings = v.object({
	smtp: v.optional(smtpSettings, {}),
	sendsPerMinute: v.pipe(
		v.optional(
			v.pipe(
				v.number(),
				v.integer(),
				v.minValue(1),
				v.maxValue(MAX_SENDS_PER_MINUTE),
			),
			60,
		),
		v.title("plugin_builtin_mail_setting_sends_per_minute"),
	),
	deliveryLogRetentionDays: v.pipe(
		v.optional(
			v.pipe(
				v.number(),
				v.integer(),
				v.minValue(1),
				v.maxValue(MAX_RETENTION_DAYS),
			),
			90,
		),
		v.title("plugin_builtin_mail_setting_log_retention_days"),
	),
});

/**
 * One recipient entry: an email address or a `@handle` of a person or people group, and the version it
 * receives. Read when the protocol is published; a target that cannot be read is logged, not sent.
 */
export const recipientRow = v.object({
	target: v.pipe(
		v.pipe(v.string(), v.trim(), v.maxLength(320)),
		v.title("plugin_builtin_mail_setting_recipient_target"),
	),
	access: v.pipe(
		v.optional(v.picklist(ACCESS_LEVELS), "public"),
		v.title("plugin_builtin_mail_setting_recipient_access"),
	),
});

/** A subject and a text body in one language; Liquid variables are allowed. */
export const template = v.object({
	subject: v.pipe(
		v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300)), ""),
		v.title("plugin_builtin_mail_setting_template_subject"),
	),
	body: v.pipe(
		v.optional(v.pipe(v.string(), v.maxLength(20_000)), ""),
		v.metadata({ widget: "textarea" }),
		v.title("plugin_builtin_mail_setting_template_body"),
	),
});

/** Whether a template is complete: its subject and its body are both filled. */
function isComplete(
	candidate: { subject: string; body: string } | undefined,
): boolean {
	return (
		candidate !== undefined && candidate.subject !== "" && candidate.body !== ""
	);
}

/**
 * The settings of one meeting type: who receives the published protocol, whether a publication only logs
 * its mails (a dry run), and the templates. Every language is optional; a type with recipients needs at
 * least one complete template, and a recipient gets the one in its own language when that is complete.
 */
export const typeSettings = v.pipe(
	v.object({
		recipients: v.pipe(
			v.optional(v.array(recipientRow), []),
			v.title("plugin_builtin_mail_setting_recipients"),
		),
		dryRun: v.pipe(
			v.optional(v.boolean(), false),
			v.title("plugin_builtin_mail_setting_dry_run"),
		),
		templates: v.pipe(
			v.optional(
				v.object({
					en: v.pipe(
						v.optional(template),
						v.title("plugin_builtin_mail_setting_template_en"),
					),
					de: v.pipe(
						v.optional(template),
						v.title("plugin_builtin_mail_setting_template_de"),
					),
				}),
				{},
			),
			v.title("plugin_builtin_mail_setting_templates"),
		),
	}),
	v.forward(
		v.check(
			(value) =>
				value.recipients.length === 0 ||
				[value.templates.en, value.templates.de].some(isComplete),
			"A type with recipients needs one complete template: a subject and a body in English or German.",
		),
		["templates"],
	),
);

export default definePlugin({
	id: "builtin:mail",
	version: "0.1.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		// Handles and people groups in the recipient list need the people registry; without it only addresses
		// are sent, and handles are logged as not sent.
		optional: { "builtin:people": "*" },
	},
	permissions: [
		{
			id: "builtin:mail.manage",
			scope: "global",
			rule: { admin: true },
			label: m.permission_manage,
		},
	],
	settings: {
		global: globalSettings,
		meetingType: typeSettings,
	},
});
