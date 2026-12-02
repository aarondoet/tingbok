/**
 * Fake SMTP server for mail tests (Mailpit in a container) with an API to read received mail.
 * Stub: implemented together with the mail plugin.
 */
export type FakeMail = {
	smtp: { host: string; port: number };
	messages(): Promise<{ to: string[]; subject: string; text: string }[]>;
	stop(): Promise<void>;
};

export async function startFakeMail(): Promise<FakeMail> {
	throw new Error(
		"The fake mail server is not available yet; it arrives with the mail plugin.",
	);
}
