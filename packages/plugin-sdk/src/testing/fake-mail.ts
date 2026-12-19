/**
 * A fake SMTP server for mail tests: an in-process server that accepts mail over plain SMTP and records
 * every message it receives, so a test can assert who got what. It speaks the commands a sender uses
 * (EHLO or HELO, MAIL, RCPT, DATA, RSET, NOOP, QUIT) and nothing else: no STARTTLS and no AUTH, so a
 * sender must connect without them. Each message is recorded once its data is complete, with the
 * dot-stuffing removed. Runs in-process, so it needs no container.
 */
import {
	createServer,
	type AddressInfo,
	type Server,
	type Socket,
} from "node:net";

/** One message the server received: its envelope and its data (headers and body, lines joined by CRLF). */
export type FakeMail = {
	from: string;
	to: string[];
	data: string;
};

export type FakeMailServer = {
	/** The address to connect to, e.g. `127.0.0.1`. */
	host: string;
	/** The port to connect to. */
	port: number;
	/** The messages received so far, in order. */
	mails(): FakeMail[];
	/** Forgets the messages received so far. */
	clear(): void;
	/** Stops listening and ends the open connections. */
	stop(): Promise<void>;
};

/** The address between the angle brackets of `MAIL FROM:<…>` or `RCPT TO:<…>`, or undefined. */
function addressOf(argument: string): string | undefined {
	const match = /^<([^>]*)>/.exec(argument.trim());
	return match ? match[1] : undefined;
}

/** Starts the fake SMTP server on a free local port. */
export async function startFakeMail(): Promise<FakeMailServer> {
	const mails: FakeMail[] = [];
	const sockets = new Set<Socket>();

	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		socket.on("error", () => sockets.delete(socket));
		converse(socket, mails);
	});
	// eslint-disable-next-line tingbok/no-bus-transport -- a test-only server on this machine, not the bus.
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;

	return {
		host: "127.0.0.1",
		port,
		mails: () => mails.map((mail) => ({ ...mail, to: [...mail.to] })),
		clear() {
			mails.length = 0;
		},
		async stop() {
			for (const socket of sockets) socket.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

/** Runs one SMTP conversation on `socket`: the greeting, then the commands, line by line. */
function converse(socket: Socket, mails: FakeMail[]): void {
	let pending = "";
	let greeted = false;
	let from: string | undefined;
	let to: string[] = [];
	let inData = false;
	let lines: string[] = [];

	const reply = (line: string) => socket.write(`${line}\r\n`);
	const reset = () => {
		from = undefined;
		to = [];
		inData = false;
		lines = [];
	};

	const command = (line: string): void => {
		const verb = line.slice(0, 4).toUpperCase();
		const argument = line.slice(4).trim();
		if (verb === "EHLO" || verb === "HELO") {
			greeted = true;
			reset();
			reply("250 tingbok-fake-mail");
		} else if (verb === "NOOP") {
			reply("250 OK");
		} else if (verb === "RSET") {
			reset();
			reply("250 OK");
		} else if (verb === "QUIT") {
			reply("221 bye");
			socket.end();
		} else if (!greeted) {
			reply("503 send EHLO or HELO first");
		} else if (verb === "MAIL") {
			const address = addressOf(argument.replace(/^FROM:/i, ""));
			if (!/^FROM:/i.test(argument) || address === undefined) {
				reply("501 expected MAIL FROM:<address>");
			} else {
				reset();
				from = address;
				reply("250 OK");
			}
		} else if (verb === "RCPT") {
			const address = addressOf(argument.replace(/^TO:/i, ""));
			if (from === undefined) {
				reply("503 send MAIL first");
			} else if (!/^TO:/i.test(argument) || address === undefined) {
				reply("501 expected RCPT TO:<address>");
			} else {
				to.push(address);
				reply("250 OK");
			}
		} else if (verb === "DATA") {
			if (from === undefined || to.length === 0) {
				reply("503 send RCPT first");
			} else {
				inData = true;
				reply("354 end data with <CRLF>.<CRLF>");
			}
		} else {
			reply("502 command not implemented");
		}
	};

	const dataLine = (line: string): void => {
		if (line === ".") {
			mails.push({
				from: from as string,
				to: [...to],
				data: lines.join("\r\n"),
			});
			reset();
			reply("250 queued");
			return;
		}
		// A line that starts with a dot was dot-stuffed by the sender.
		lines.push(line.startsWith("..") ? line.slice(1) : line);
	};

	reply("220 tingbok-fake-mail ready");
	socket.setEncoding("utf8");
	socket.on("data", (chunk: string) => {
		pending += chunk;
		let end = pending.indexOf("\r\n");
		while (end !== -1) {
			const line = pending.slice(0, end);
			pending = pending.slice(end + 2);
			if (inData) dataLine(line);
			else command(line);
			end = pending.indexOf("\r\n");
		}
	});
}
