/*
 * A mail catcher for the integration tests: Mailpit in a container (the image the development compose file
 * uses), reached over SMTP for the sending and over its HTTP API for reading what arrived. Each test file
 * starts its own catcher and clears it between tests.
 */
import {
	GenericContainer,
	type StartedTestContainer,
	Wait,
} from "testcontainers";

const IMAGE = "axllent/mailpit:v1.34";
const SMTP_PORT = 1025;
const HTTP_PORT = 8025;

/** A mail as Mailpit lists it: who it went to, its subject and the names of its files. */
export interface CaughtMail {
	id: string;
	to: string[];
	subject: string;
	attachments: { filename: string; contentType: string; size: number }[];
}

export interface MailCatcher {
	/** The SMTP server the mail is sent to (no encryption, no login: a catcher accepts any mail). */
	smtp: { host: string; port: number };
	/** Every mail that arrived since the last clear, oldest first. */
	mails(): Promise<CaughtMail[]>;
	/** The bytes of one attachment of a caught mail. */
	attachment(mailId: string, index: number): Promise<Uint8Array>;
	/** The plain-text body of a caught mail. */
	text(mailId: string): Promise<string>;
	clear(): Promise<void>;
	stop(): Promise<void>;
}

/** Starts a catcher in a container and waits until its HTTP API answers. */
export async function startMailCatcher(): Promise<MailCatcher> {
	const container: StartedTestContainer = await new GenericContainer(IMAGE)
		.withExposedPorts(SMTP_PORT, HTTP_PORT)
		.withWaitStrategy(Wait.forHttp("/api/v1/info", HTTP_PORT))
		.start();
	const api = `http://${container.getHost()}:${container.getMappedPort(HTTP_PORT)}/api/v1`;
	return {
		smtp: {
			host: container.getHost(),
			port: container.getMappedPort(SMTP_PORT),
		},
		async mails() {
			const response = await fetch(`${api}/messages?limit=200`);
			const body = (await response.json()) as {
				messages: {
					ID: string;
					To: { Address: string }[];
					Subject: string;
				}[];
			};
			const listed = [...body.messages].reverse();
			const mails: CaughtMail[] = [];
			for (const message of listed) {
				const detail = (await (
					await fetch(`${api}/message/${message.ID}`)
				).json()) as {
					Attachments: {
						FileName: string;
						ContentType: string;
						Size: number;
					}[];
				};
				mails.push({
					id: message.ID,
					to: message.To.map((to) => to.Address.toLowerCase()),
					subject: message.Subject,
					attachments: detail.Attachments.map((file) => ({
						filename: file.FileName,
						contentType: file.ContentType,
						size: file.Size,
					})),
				});
			}
			return mails;
		},
		async attachment(mailId, index) {
			const detail = (await (
				await fetch(`${api}/message/${mailId}`)
			).json()) as {
				Attachments: { PartID: string }[];
			};
			const part = detail.Attachments[index];
			if (part === undefined)
				throw new Error(`No attachment ${index} on ${mailId}`);
			const response = await fetch(
				`${api}/message/${mailId}/part/${part.PartID}`,
			);
			return new Uint8Array(await response.arrayBuffer());
		},
		async text(mailId) {
			const detail = (await (
				await fetch(`${api}/message/${mailId}`)
			).json()) as { Text: string };
			return detail.Text;
		},
		async clear() {
			await fetch(`${api}/messages`, { method: "DELETE" });
		},
		async stop() {
			await container.stop();
		},
	};
}
