/* What other plugins add to mail: a way to send it, and kinds of recipients. */
import {
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { delivery } from "./schema.ts";
import type { MailTransport, RecipientType } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

const MAIL = "builtin:mail" as PluginId;
const SERVICE = "example:service/api";
const { m: texts } = sampleMessages("plugin_example_service_", [
	"title",
	"description",
	"transport",
	"holder",
]);

const send = vi.fn<MailTransport["send"]>(async () => {});
const isConfigured = vi.fn(async () => true);
const resolve = vi.fn<RecipientType["resolve"]>();

const database = await useTestDatabase();
let host: TestHost;
let service: ServerContext;

beforeAll(async () => {
	host = await createTestHost({
		database: databaseFromEnv(database.env),
		types: [{ id: "board", name: "Board" }],
		protocols: [
			{
				id: "p-1",
				slug: "2026-01-05-board",
				typeId: "board",
				title: "Board meeting",
				publishedAt: "2026-01-05T10:00:00Z",
				publicText: "public text",
				internalText: "internal text",
			},
		],
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: "example:service",
					version: "1.0.0",
					apiVersion: "^0.0.0",
					title: texts.title as never,
					description: texts.description as never,
					dependencies: { required: { "builtin:mail": "*" } },
				}),
				server: {
					actions: {},
					setup: (ctx: ServerContext) => {
						service = ctx;
						const mail = ctx.plugins.get("builtin:mail")!;
						mail.registerTransport({
							id: "api",
							label: texts.transport as never,
							isConfigured,
							send,
						});
						mail.registerTransport({
							id: "always",
							label: texts.transport as never,
							send,
						});
						mail.registerRecipientType({
							id: "holder",
							label: texts.holder as never,
							resolve,
						});
					},
				} as never,
			},
		],
	});
	expect([...host.failures]).toEqual([]);
});
afterAll(() => host?.close());

beforeEach(async () => {
	vi.clearAllMocks();
	await choose("");
});

const act = (name: string, input: object = {}) =>
	host.db(MAIL).transaction(async (tx) =>
		host.action(MAIL, name)!.def.handler(
			input as never,
			{
				db: tx,
				actor: { kind: "user", id: "admin" },
			} as never,
		),
	);
const choose = (key: string) => act("chooseTransport", { key });
/** Mail's exports, as the service's plugin gets them. */
const mail = () => service.plugins.get("builtin:mail")!;
const rowOf = async (deliveryId: string) =>
	(await host.db(MAIL).select().from(delivery)).find(
		({ id }) => id === deliveryId,
	)!;

it("sends through the transport an administrator chose, with everything the mail has", async () => {
	await expect(act("transports")).resolves.toEqual({
		chosen: "",
		ready: false,
		transports: [
			{ key: "example:service/always", label: expect.any(String) },
			{ key: SERVICE, label: expect.any(String) },
		],
	});
	await expect(mail().isConfigured()).resolves.toBe(false);
	await expect(choose(SERVICE)).resolves.toEqual({ outcome: "saved" });
	await expect(act("transports")).resolves.toMatchObject({
		chosen: SERVICE,
		ready: true,
	});
	const content = new TextEncoder().encode("file");
	const { deliveryId } = await mail().sendMail({
		to: "ada@example.org",
		cc: ["bo@example.org"],
		replyTo: "office@example.org",
		subject: "Hello",
		html: "<p>Hi</p>",
		attachments: [{ filename: "a.txt", content, contentType: "text/plain" }],
		idempotencyKey: "service-1",
	});
	await host.runJob(MAIL, "send", { deliveryId });
	expect(send).toHaveBeenCalledExactlyOnceWith({
		deliveryId,
		to: "ada@example.org",
		cc: ["bo@example.org"],
		replyTo: "office@example.org",
		subject: "Hello",
		html: "<p>Hi</p>",
		attachments: [
			{
				filename: "a.txt",
				content: expect.objectContaining({ length: content.length }),
				contentType: "text/plain",
			},
		],
	});
	expect(await rowOf(deliveryId)).toMatchObject({
		state: "sent",
		sender: "example:service",
	});
});

it("needs no check of its settings for a transport that has none", async () => {
	await choose("example:service/always");
	await expect(mail().isConfigured()).resolves.toBe(true);
});

it("is not set up while the chosen transport is not, and never falls back to SMTP", async () => {
	const { global } = host.settingsOf(MAIL)!;
	const by = { actor: { kind: "plugin" as const, id: MAIL } };
	await global.set(
		{ smtp: { host: "smtp.example.org", from: "noreply@example.org" } },
		by,
	);
	await expect(mail().isConfigured()).resolves.toBe(true);
	await choose(SERVICE);
	const { deliveryId } = await mail().sendMail({
		to: "ada@example.org",
		subject: "Hello",
		text: "Hi",
		idempotencyKey: "service-2",
	});
	isConfigured.mockResolvedValue(false);
	try {
		await expect(mail().isConfigured()).resolves.toBe(false);
		await expect(act("transports")).resolves.toMatchObject({
			chosen: SERVICE,
			ready: false,
		});
		await host.runJob(MAIL, "send", { deliveryId });
	} finally {
		isConfigured.mockResolvedValue(true);
	}
	expect(send).not.toHaveBeenCalled();
	// The mail waits for its next attempt.
	expect(await rowOf(deliveryId)).toMatchObject({
		state: "queued",
		attempts: 1,
		lastError: expect.stringContaining("MailNotConfiguredError"),
	});
	await global.set({ smtp: { host: "", from: "" } }, by);
});

it("does not take a transport nobody has", async () => {
	await expect(choose("example:gone/api")).resolves.toEqual({
		outcome: "unknown",
	});
	await expect(act("transports")).resolves.toMatchObject({ chosen: "" });
});

it("mails the recipients a plugin finds, and tries again when it fails without mailing anybody twice", async () => {
	await choose(SERVICE);
	await host
		.settingsOf(MAIL)!
		.type("board")
		.set(
			{
				recipients: [
					{ target: "example:service/holder:Chair", access: "public" },
					{ target: "office@example.org", access: "public" },
				],
				templates: { fr: { subject: "Compte rendu", body: "Ci-joint." } },
			},
			{ actor: { kind: "plugin", id: MAIL } },
		);
	resolve.mockRejectedValueOnce(new Error("directory down"));
	resolve.mockResolvedValue([{ address: "chair@example.org", locale: "fr" }]);
	await host.hooks.run(
		"protocol.publish",
		{ protocolId: "p-1", typeId: "board" },
		{ tx: host.db(MAIL) },
	);
	const mailed = async () =>
		(await host.db(MAIL).select().from(delivery))
			.filter(({ kind }) => kind === "publish")
			.map(({ toAddress, locale, sender }) => [toAddress, locale, sender])
			.sort();
	const office = ["office@example.org", "fr", MAIL];
	await host.deliverEvents().catch(() => {});
	expect(await mailed()).toEqual([office]);
	await host.deliverEvents();
	expect(await mailed()).toEqual([["chair@example.org", "fr", MAIL], office]);
	expect(resolve).toHaveBeenLastCalledWith({
		protocolId: "p-1",
		typeId: "board",
		value: "Chair",
		access: "public",
	});
});
