/*
 * The plain values of `builtin:mail` that the manifest, the queue and the transport share. This file
 * imports nothing, so every module can read it without loading the plugin's messages or the mail library.
 */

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
	 * not sent again). Refused with a `MailNotConfiguredError` when no SMTP server is set.
	 */
	sendMail(input: SendMailInput): Promise<{
		deliveryId: string;
		state: string;
		duplicate: boolean;
	}>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:mail": MailExports;
	}
}
