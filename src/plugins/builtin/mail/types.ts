/*
 * The plain values of `builtin:mail` that the manifest, the queue and the transport share. This file
 * imports nothing at runtime (only the SDK's types), so every module can read it without loading the
 * plugin's messages or the mail library.
 */
import type { HookSpec } from "@tingbok/plugin-sdk";

/** The instance default language: the one template every meeting type must fill completely. */
export const DEFAULT_LOCALE = "en";

/** The languages a template may be written in (the instance's languages). */
export const TEMPLATE_LOCALES = ["en", "de"] as const;

/** How a recipient receives the protocol: its public version (the default) or the internal one. */
export const ACCESS_LEVELS = ["public", "internal"] as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** The connection security of the SMTP server. */
export const SECURITY_MODES = ["starttls", "tls", "none"] as const;

/** The upper bounds of the send limit and of the delivery log's retention. */
export const MAX_SENDS_PER_MINUTE = 10_000;
export const MAX_RETENTION_DAYS = 3650;

/** A mail another plugin sends through `sendMail`. */
export type SendMailInput = {
	/** An email address (any address, not only a user's). */
	to: string;
	subject: string;
	text?: string;
	html?: string;
	attachments?: {
		filename: string;
		content: Uint8Array;
		contentType?: string;
	}[];
	/** Required. A repeated key never sends twice, so a retried call is safe. Keys are 1 to 200 characters. */
	idempotencyKey: string;
	/** The language the mail is written in, recorded in the log. */
	locale?: string;
};

/** The library API of `builtin:mail`, for other plugins. */
export interface MailExports {
	/**
	 * Queues a mail and returns its log row. `duplicate` is true when the key was already queued (the mail is
	 * not sent again). Only at system level: the calling plugin decides who may send what to whom. Refused with a `MailNotConfiguredError` when no SMTP server is set.
	 */
	sendMail(input: SendMailInput): Promise<{
		deliveryId: string;
		state: string;
		duplicate: boolean;
	}>;
	/** Whether an SMTP server is set, so that a plugin can skip mail instead of being refused. */
	isConfigured(): Promise<boolean>;
}

/**
 * A new mail as `mail.before-queue` shows it, before it is stored. A handler may patch the subject, the
 * text, the HTML body or the recipient, or veto the mail. The recipient is an address, not a handle.
 */
export interface MailBeforeQueue {
	kind: string;
	to: string;
	subject: string;
	text?: string;
	html?: string;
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
