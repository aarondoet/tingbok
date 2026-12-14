import { describe, expect, it, vi } from "vitest";
import {
	type SmtpSettings,
	smtpTransport,
	type TransporterFactory,
} from "./transport.ts";

const settings: SmtpSettings = {
	host: "smtp.example.org",
	port: 587,
	security: "starttls",
	user: "mailer",
	password: "s3cret",
	from: "Tingbok <no-reply@example.org>",
};

function fakeFactory(sendMail = vi.fn(async () => ({}))) {
	const close = vi.fn();
	const options = vi.fn();
	const create: TransporterFactory = (given) => {
		options(given);
		return { sendMail, close };
	};
	return { create, sendMail, close, options };
}

describe("the SMTP transport", () => {
	it("connects with the configured server, security and login", async () => {
		const fake = fakeFactory();
		await smtpTransport(settings, fake.create).send({
			to: "ada@example.org",
			subject: "Minutes",
			text: "Attached.",
			attachments: [],
		});
		expect(fake.options).toHaveBeenCalledWith(
			expect.objectContaining({
				host: "smtp.example.org",
				port: 587,
				secure: false,
				requireTLS: true,
				ignoreTLS: false,
				auth: { user: "mailer", pass: "s3cret" },
			}),
		);
	});

	it("connects over TLS from the start, and without encryption on request", async () => {
		const tls = fakeFactory();
		await smtpTransport(
			{ ...settings, port: 465, security: "tls" },
			tls.create,
		).send({
			to: "a@example.org",
			subject: "s",
			text: "t",
			attachments: [],
		});
		expect(tls.options).toHaveBeenCalledWith(
			expect.objectContaining({ secure: true, requireTLS: false }),
		);
		const plain = fakeFactory();
		await smtpTransport(
			{ ...settings, port: 25, security: "none", user: "" },
			plain.create,
		).send({ to: "a@example.org", subject: "s", text: "t", attachments: [] });
		expect(plain.options).toHaveBeenCalledWith(
			expect.objectContaining({ ignoreTLS: true, auth: undefined }),
		);
	});

	it("sends the mail with its attachments and closes the connection", async () => {
		const fake = fakeFactory();
		const content = new Uint8Array([1, 2, 3]);
		await smtpTransport(settings, fake.create).send({
			to: "ada@example.org",
			subject: "Minutes",
			html: "<p>Attached.</p>",
			attachments: [
				{ filename: "minutes.pdf", content, contentType: "application/pdf" },
			],
		});
		expect(fake.sendMail).toHaveBeenCalledWith({
			from: settings.from,
			to: "ada@example.org",
			subject: "Minutes",
			html: "<p>Attached.</p>",
			attachments: [
				{ filename: "minutes.pdf", content, contentType: "application/pdf" },
			],
		});
		expect(fake.close).toHaveBeenCalledTimes(1);
	});

	it("passes a text body as text, and closes the connection when sending fails", async () => {
		const failing = fakeFactory(
			vi.fn(async () => Promise.reject(new Error("550 no such user"))),
		);
		await expect(
			smtpTransport(settings, failing.create).send({
				to: "x@example.org",
				subject: "s",
				text: "plain",
				attachments: [],
			}),
		).rejects.toThrow("550 no such user");
		expect(failing.sendMail).toHaveBeenCalledWith(
			expect.objectContaining({ text: "plain" }),
		);
		expect(failing.close).toHaveBeenCalledTimes(1);
	});
});
