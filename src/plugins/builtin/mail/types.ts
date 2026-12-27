/*
 * The plain values of `builtin:mail` that the manifest, the queue and the transport share. This file
 * imports nothing at runtime (only the SDK's types), so every module can read it without loading the
 * plugin's messages or the mail library.
 */
import type { HookSpec, I18nKey, PluginId } from "@tingbok/plugin-sdk";

/** The language of a recipient nobody knows more about, and the first one to fall back to. */
export const DEFAULT_LOCALE = "en";

/** How a recipient receives the protocol: its public version (the default) or the internal one. */
export const ACCESS_LEVELS = ["public", "internal"] as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** The connection security of the SMTP server. */
export const SECURITY_MODES = ["starttls", "tls", "none"] as const;

/** The longest recipient of the settings: an address, a handle, or the recipients of a plugin with their value. */
export const MAX_TARGET = 400;

/** The upper bounds of the send limit and of the delivery log's retention. */
export const MAX_SENDS_PER_MINUTE = 10_000;
export const MAX_RETENTION_DAYS = 3650;

/** A file of a mail. */
export type MailAttachment = {
	filename: string;
	content: Uint8Array;
	contentType: string;
};

/** A mail another plugin sends through `sendMail`. */
export type SendMailInput = {
	/** An email address (any address, not only a user's). */
	to: string;
	/** More addresses that get the same mail, and that every recipient sees. */
	cc?: string[];
	/** The address answers go to, instead of the sender's. */
	replyTo?: string;
	subject: string;
	text?: string;
	html?: string;
	attachments?: (Omit<MailAttachment, "contentType"> & {
		contentType?: string;
	})[];
	/** Required. A repeated key never sends twice, so a retried call is safe. Keys are 1 to 200 characters. */
	idempotencyKey: string;
	/** The language the mail is written in, recorded in the log. */
	locale?: string;
};

/** A mail as it leaves the instance. */
export type OutgoingMail = {
	/** The mail's entry in the delivery log: the same for every attempt, so a service can recognise a repeated one. */
	deliveryId: string;
	to: string;
	cc: string[];
	replyTo?: string;
	subject: string;
	text?: string;
	html?: string;
	attachments: MailAttachment[];
};

/**
 * A way to send mail other than SMTP, such as the web API of a mail service. Administrators choose one for the whole
 * instance; the plugin has the settings it needs, the sender's address among them.
 */
export interface MailTransport {
	/** Lower-case words; the key of the transport is `<pluginId>/<id>`. */
	id: string;
	/** Its name in the settings, a message of the plugin. */
	label: I18nKey;
	/** Whether it can send now, for example because its key is set; without this it always can. */
	isConfigured?(): Promise<boolean>;
	/**
	 * Sends the mail, at system level: resolves once the service took it over, and rejects otherwise. The mail is then
	 * tried again later, up to five times, and the log shows the error's message. Give up after a minute at most.
	 */
	send(mail: OutgoingMail): Promise<void>;
}

/** Whom a mail goes to: a person of the people directory, or an address with the language to write in. */
export type MailRecipient =
	{ personId: string } | { address: string; locale?: string };

/**
 * Recipients a plugin finds when the mail is written, such as the holders of an office. A meeting type and a rule
 * name them like an address or a handle.
 */
export interface RecipientType {
	/** Lower-case words; the key of the type is `<pluginId>/<id>`. */
	id: string;
	/** Its name in the settings, a message of the plugin: "Holders of an office". */
	label: I18nKey;
	/** The label of a text the settings ask for, such as the name of the office; without it there is none. */
	value?: I18nKey;
	/**
	 * The recipients, at system level. `access` is the version of the protocol they get, `internal` for the one with
	 * its internal parts. When it throws, the other recipients get their mail and this one is tried again.
	 */
	resolve(input: {
		protocolId: string;
		typeId: string;
		value: string;
		access: AccessLevel;
	}): Promise<MailRecipient[]>;
}

/** The library API of `builtin:mail`, for other plugins. */
export interface MailExports {
	/**
	 * Queues a mail and returns its log row. `duplicate` is true when the key was already queued (the mail is
	 * not sent again). Only at system level: the calling plugin decides who may send what to whom. Refused with a
	 * `MailNotConfiguredError` while mail is not set up. The log names the calling plugin.
	 */
	sendMail(input: SendMailInput): Promise<{
		deliveryId: string;
		state: string;
		duplicate: boolean;
	}>;
	/** Whether mail is set up, so that a plugin can skip mail instead of being refused. */
	isConfigured(): Promise<boolean>;
	/** Adds a way to send mail. Call it with `ctx.plugins.extend` in your setup. */
	registerTransport(transport: MailTransport): void;
	/** Adds a kind of recipients. Call it with `ctx.plugins.extend` in your setup. */
	registerRecipientType(type: RecipientType): void;
}

/**
 * A new mail as `mail.before-queue` shows it, before it is stored. A handler may patch the recipients, the subject,
 * the text, the HTML body and the files, or veto the mail. Recipients are addresses, not handles.
 */
export interface MailBeforeQueue {
	kind: string;
	/** The plugin that sends it: `builtin:mail` for published protocols, rules and test mails. */
	readonly sender: PluginId;
	to: string;
	cc?: string[];
	replyTo?: string;
	subject: string;
	text?: string;
	html?: string;
	attachments?: MailAttachment[];
	locale?: string;
	protocolId?: string;
	typeId?: string;
	personId?: string;
}

/**
 * A mail's send result as `mail.sent` and `mail.failed` report it. It names the mail and its context, but
 * neither the address nor the error text.
 */
export interface MailDelivery {
	deliveryId: string;
	kind: string;
	/** The plugin that sent it; absent for a mail from before this was recorded. */
	sender?: PluginId;
	protocolId?: string;
	typeId?: string;
	personId?: string;
}

/** A failed send: `final` is true when no attempt is left, false when the send is retried. */
export interface MailFailed extends MailDelivery {
	final: boolean;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:mail": MailExports;
	}
	interface PluginHookPoints {
		"builtin:mail/mail.before-queue": HookSpec<MailBeforeQueue, "before">;
		"builtin:mail/mail.sent": HookSpec<MailDelivery, "after">;
		"builtin:mail/mail.failed": HookSpec<MailFailed, "after">;
	}
}
