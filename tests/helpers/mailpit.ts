/*
 * A mail catcher for the integration and end-to-end tests: Mailpit in a container (the image the development
 * compose file uses), reached over SMTP for the sending and over its HTTP API for reading what arrived. Each
 * test file starts its own catcher and clears it between tests. Where Mailpit already runs (a CI service, or a
 * job without access to a container runtime), `MAILPIT_HOST` and optionally `MAILPIT_SMTP_PORT` and
 * `MAILPIT_HTTP_PORT` name it, and no container is started.
 */
import {
	GenericContainer,
	type StartedTestContainer,
	Wait,
} from "testcontainers";

const IMAGE = "axllent/mailpit:v1.34";
const SMTP_PORT = 1025;
const HTTP_PORT = 8025;

/**
 * How long an end-to-end test waits for a mail. The send limit is shared by the whole instance (sends per minute),
 * and a mail over it waits for the next minute's window, so a wait covers one window plus the delivery itself.
 */
export const MAIL_WAIT_MS = 90_000;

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

/** Where a catcher listens, and how to stop it when this file started it. */
type Endpoints = {
	host: string;
	smtpPort: number;
	httpPort: number;
	stop: () => Promise<void>;
};

/** The catcher named by the environment, or a new one in a container. */
async function endpointsOf(): Promise<Endpoints> {
	const host = process.env.MAILPIT_HOST;
	if (host !== undefined) {
		return {
			host,
			smtpPort: Number(process.env.MAILPIT_SMTP_PORT ?? SMTP_PORT),
			httpPort: Number(process.env.MAILPIT_HTTP_PORT ?? HTTP_PORT),
			// Someone else runs it, so this file does not stop it.
			stop: async () => {},
		};
	}
	const container: StartedTestContainer = await new GenericContainer(IMAGE)
		.withExposedPorts(SMTP_PORT, HTTP_PORT)
		.withWaitStrategy(Wait.forHttp("/api/v1/info", HTTP_PORT))
		.start();
	return {
		host: container.getHost(),
		smtpPort: container.getMappedPort(SMTP_PORT),
		httpPort: container.getMappedPort(HTTP_PORT),
		stop: async () => {
			await container.stop();
		},
	};
}

/** Polls `url` until it answers, for up to thirty seconds. */
async function untilAnswering(url: string): Promise<void> {
	const deadline = performance.now() + 30_000;
	for (;;) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {
			// Not listening yet.
		}
		if (performance.now() > deadline)
			throw new Error(`Mailpit did not answer: ${url}`);
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
}

/** Starts a catcher (or uses the one the environment names) and waits until its HTTP API answers. */
export async function startMailCatcher(): Promise<MailCatcher> {
	const endpoints = await endpointsOf();
	const api = `http://${endpoints.host}:${endpoints.httpPort}/api/v1`;
	await untilAnswering(`${api}/info`);
	return {
		smtp: {
			host: endpoints.host,
			port: endpoints.smtpPort,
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
			await endpoints.stop();
		},
	};
}

/**
 * Starts one catcher for a whole run and names it in the environment, so that every test file that calls
 * `startMailCatcher` uses it. The mail settings are global: two files that each started their own catcher
 * would point the server at whichever configured last. Returns the function that stops the catcher, a no-op when
 * the environment already names one.
 */
export async function shareMailCatcher(): Promise<() => Promise<void>> {
	if (process.env.MAILPIT_HOST !== undefined) return async () => {};
	const endpoints = await endpointsOf();
	await untilAnswering(
		`http://${endpoints.host}:${endpoints.httpPort}/api/v1/info`,
	);
	process.env.MAILPIT_HOST = endpoints.host;
	process.env.MAILPIT_SMTP_PORT = String(endpoints.smtpPort);
	process.env.MAILPIT_HTTP_PORT = String(endpoints.httpPort);
	return endpoints.stop;
}
