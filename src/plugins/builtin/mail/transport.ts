/*
 * The SMTP transport of `builtin:mail`: one connection per mail (no connection is kept between mails, so
 * an instance holds no state that another instance could not rebuild from the settings). The password is
 * used here only and is never returned to a caller or written to a log.
 */
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import type { SECURITY_MODES } from "./types.ts";

export type SmtpSettings = {
	host: string;
	port: number;
	security: (typeof SECURITY_MODES)[number];
	user: string;
	password: string;
	from: string;
};

/**
 * The SMTP server of the global settings, or `undefined` when mail is not configured (no host, or no sender
 * address). Used by the plugin's send path and by the tests, so both read the settings the same way.
 */
export function smtpSettingsOf(smtp: SmtpSettings): SmtpSettings | undefined {
	if (smtp.host === "" || smtp.from === "") return undefined;
	return {
		host: smtp.host,
		port: smtp.port,
		security: smtp.security,
		user: smtp.user,
		password: smtp.password,
		from: smtp.from,
	};
}

/** A file of a mail, already read from storage. */
export type OutgoingAttachment = {
	filename: string;
	content: Uint8Array;
	contentType: string;
};

export type OutgoingMail = {
	to: string;
	subject: string;
	text?: string;
	html?: string;
	attachments: OutgoingAttachment[];
};

/** Sends one mail; resolves once the mail server accepted it, and rejects with the reason otherwise. */
export interface MailTransport {
	send(mail: OutgoingMail): Promise<void>;
}

/** Creates a nodemailer transporter for the options (a seam for tests). */
export type TransporterFactory = (options: SMTPTransport.Options) => {
	sendMail(message: object): Promise<unknown>;
	close(): void;
};

/** The transport of the SMTP settings. The timeouts keep a dead server from holding a job. */
export function smtpTransport(
	settings: SmtpSettings,
	create: TransporterFactory = nodemailer.createTransport,
): MailTransport {
	return {
		send: async (mail) => {
			const transporter = create({
				host: settings.host,
				port: settings.port,
				secure: settings.security === "tls",
				requireTLS: settings.security === "starttls",
				ignoreTLS: settings.security === "none",
				auth:
					settings.user === ""
						? undefined
						: { user: settings.user, pass: settings.password },
				connectionTimeout: 15_000,
				greetingTimeout: 15_000,
				socketTimeout: 60_000,
			});
			try {
				await transporter.sendMail({
					from: settings.from,
					to: mail.to,
					subject: mail.subject,
					...(mail.text !== undefined ? { text: mail.text } : {}),
					...(mail.html !== undefined ? { html: mail.html } : {}),
					attachments: mail.attachments.map((file) => ({
						filename: file.filename,
						content: file.content,
						contentType: file.contentType,
					})),
				});
			} finally {
				transporter.close();
			}
		},
	};
}
