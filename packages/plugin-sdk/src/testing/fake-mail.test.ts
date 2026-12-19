import { connect, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FakeMailServer, startFakeMail } from "./fake-mail.ts";

/** A line-based SMTP client for the tests: it sends a command and reads the reply that follows. */
async function smtp(port: number) {
	const socket: Socket = connect(port, "127.0.0.1");
	socket.setEncoding("utf8");
	let buffered = "";
	const waiting: ((line: string) => void)[] = [];
	const lines: string[] = [];
	socket.on("data", (chunk: string) => {
		buffered += chunk;
		let end = buffered.indexOf("\r\n");
		while (end !== -1) {
			const line = buffered.slice(0, end);
			buffered = buffered.slice(end + 2);
			const next = waiting.shift();
			if (next) next(line);
			else lines.push(line);
			end = buffered.indexOf("\r\n");
		}
	});
	const read = () =>
		new Promise<string>((resolve) => {
			const queued = lines.shift();
			if (queued !== undefined) resolve(queued);
			else waiting.push(resolve);
		});
	await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
	return {
		next: read,
		async send(line: string): Promise<string> {
			socket.write(`${line}\r\n`);
			return read();
		},
		write(text: string) {
			socket.write(text);
		},
		closed: new Promise<void>((resolve) =>
			socket.once("close", () => resolve()),
		),
		socket,
	};
}

describe("the fake mail server", () => {
	let server: FakeMailServer;

	beforeEach(async () => {
		server = await startFakeMail();
	});

	afterEach(async () => {
		await server.stop();
	});

	it("greets, then records a message with its envelope, undoing the dot-stuffing", async () => {
		const client = await smtp(server.port);
		expect(await client.next()).toBe("220 tingbok-fake-mail ready");
		expect(await client.send("EHLO sender.test")).toBe("250 tingbok-fake-mail");
		expect(await client.send("MAIL FROM:<pia@example.org> SIZE=120")).toBe(
			"250 OK",
		);
		expect(await client.send("RCPT TO:<ben@example.org>")).toBe("250 OK");
		expect(await client.send("RCPT TO:<dora@example.org>")).toBe("250 OK");
		expect(await client.send("DATA")).toBe("354 end data with <CRLF>.<CRLF>");
		client.write(
			"Subject: Agenda\r\n\r\nFirst line\r\n..a line that starts with a dot\r\n.\r\n",
		);
		expect(await client.next()).toBe("250 queued");
		expect(server.mails()).toEqual([
			{
				from: "pia@example.org",
				to: ["ben@example.org", "dora@example.org"],
				data: "Subject: Agenda\r\n\r\nFirst line\r\n.a line that starts with a dot",
			},
		]);
		await client.send("QUIT");
		await client.closed;
	});

	it("accepts HELO and keeps one message per transaction", async () => {
		const client = await smtp(server.port);
		await client.next();
		expect(await client.send("HELO sender.test")).toBe("250 tingbok-fake-mail");
		await client.send("MAIL FROM:<a@example.org>");
		await client.send("RCPT TO:<b@example.org>");
		await client.send("DATA");
		client.write("one\r\n.\r\n");
		await client.next();
		await client.send("MAIL FROM:<c@example.org>");
		await client.send("RCPT TO:<d@example.org>");
		await client.send("DATA");
		client.write("two\r\n.\r\n");
		await client.next();
		expect(server.mails().map((mail) => [mail.from, mail.data])).toEqual([
			["a@example.org", "one"],
			["c@example.org", "two"],
		]);
		await client.send("QUIT");
	});

	it("refuses commands before the greeting, and a transaction out of order", async () => {
		const client = await smtp(server.port);
		await client.next();
		expect(await client.send("MAIL FROM:<a@example.org>")).toBe(
			"503 send EHLO or HELO first",
		);
		await client.send("EHLO sender.test");
		expect(await client.send("RCPT TO:<b@example.org>")).toBe(
			"503 send MAIL first",
		);
		await client.send("MAIL FROM:<a@example.org>");
		expect(await client.send("DATA")).toBe("503 send RCPT first");
		expect(await client.send("MAIL a@example.org")).toBe(
			"501 expected MAIL FROM:<address>",
		);
		expect(await client.send("MAIL FROM:a@example.org")).toBe(
			"501 expected MAIL FROM:<address>",
		);
		expect(await client.send("RCPT b@example.org")).toBe(
			"501 expected RCPT TO:<address>",
		);
		expect(await client.send("RCPT FROM:<b@example.org>")).toBe(
			"501 expected RCPT TO:<address>",
		);
		expect(server.mails()).toEqual([]);
		await client.send("QUIT");
	});

	it("answers NOOP, RSET and an unknown command, and RSET forgets the envelope", async () => {
		const client = await smtp(server.port);
		await client.next();
		await client.send("EHLO sender.test");
		expect(await client.send("NOOP")).toBe("250 OK");
		await client.send("MAIL FROM:<a@example.org>");
		await client.send("RCPT TO:<b@example.org>");
		expect(await client.send("RSET")).toBe("250 OK");
		expect(await client.send("DATA")).toBe("503 send RCPT first");
		expect(await client.send("VRFY <b@example.org>")).toBe(
			"502 command not implemented",
		);
		await client.send("QUIT");
	});

	it("keeps the mails it recorded until they are cleared, and returns copies", async () => {
		const client = await smtp(server.port);
		await client.next();
		await client.send("EHLO sender.test");
		await client.send("MAIL FROM:<a@example.org>");
		await client.send("RCPT TO:<b@example.org>");
		await client.send("DATA");
		client.write("hello\r\n.\r\n");
		await client.next();
		const [copy] = server.mails();
		copy?.to.push("tampered@example.org");
		expect(server.mails()[0]?.to).toEqual(["b@example.org"]);
		server.clear();
		expect(server.mails()).toEqual([]);
		await client.send("QUIT");
	});

	it("stops, ending the open connections", async () => {
		const client = await smtp(server.port);
		await client.next();
		await server.stop();
		await client.closed;
		server = await startFakeMail();
	});
});

describe("a sender that resets its connection", () => {
	it("is forgotten without a message, and the server goes on", async () => {
		const server = await startFakeMail();
		try {
			const client = await smtp(server.port);
			await client.next();
			client.socket.resetAndDestroy();
			await client.closed;
			expect(server.mails()).toEqual([]);
			const next = await smtp(server.port);
			expect(await next.next()).toBe("220 tingbok-fake-mail ready");
			await next.send("QUIT");
		} finally {
			await server.stop();
		}
	});
});
