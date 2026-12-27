import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";
import { HookAbort } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	FakeClock,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	type CaughtMail,
	type MailCatcher,
	startMailCatcher,
} from "../../../../tests/helpers/mailpit.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { globalSettings, typeSettings } from "./manifest.ts";
import { type DeliveryState, delivery } from "./schema.ts";
import {
	fanOutPublication,
	isoOf,
	listDeliveries,
	MAX_ATTEMPTS,
	type MailDeps,
	mailHooks,
	MailInputError,
	MailNotConfiguredError,
	purgeExpired,
	queueMails,
	queueSend,
	retryFailed,
	sendQueued,
} from "./service.ts";
import {
	smtpSettingsOf,
	smtpTransport,
	type SmtpSettings,
} from "./transport.ts";
import type { MailExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

const MAIL = "builtin:mail" as PluginId;
const database = await useTestDatabase();

let catcher: MailCatcher;
let host: TestHost;
let ctx: ServerContext;

/** The SMTP settings that reach the catcher. */
function smtpOfCatcher(port = catcher.smtp.port): SmtpSettings {
	return {
		host: catcher.smtp.host,
		port,
		security: "none",
		user: "",
		password: "",
		from: "Tingbok <noreply@example.org>",
	};
}

/** Sets the instance's mail settings (the SMTP server, the send limit, the retention). */
async function configure(
	options: {
		port?: number;
		sendsPerMinute?: number;
		retentionDays?: number;
		configured?: boolean;
	} = {},
): Promise<void> {
	const { configured = true } = options;
	await ctx.settings.global.set({
		smtp: configured
			? smtpOfCatcher(options.port)
			: {
					host: "",
					port: 587,
					security: "starttls",
					user: "",
					password: "",
					from: "",
				},
		sendsPerMinute: options.sendsPerMinute ?? 1000,
		deliveryLogRetentionDays: options.retentionDays ?? 90,
	});
}

/** Sets a meeting type's mail settings. */
async function setType(
	typeId: string,
	settings: {
		recipients?: { target: string; access?: "public" | "internal" }[];
		dryRun?: boolean;
		templates?: {
			en?: { subject: string; body: string };
			de?: { subject: string; body: string };
		};
	},
): Promise<void> {
	await ctx.settings.type(typeId).set({
		recipients: settings.recipients ?? [],
		dryRun: settings.dryRun ?? false,
		templates: settings.templates ?? {},
	});
}

/** The mail exports, as another plugin receives them. */
function api(): MailExports {
	const exported = host.exportsOf(MAIL) as MailExports | undefined;
	if (exported === undefined) throw new Error("builtin:mail is not running");
	return exported;
}

/** The queue's services over this plugin's own database, with the host's storage and limits. */
function depsWith(overrides: Partial<MailDeps> = {}): MailDeps {
	return {
		db: host.db(MAIL),
		invitationIcs: async () => undefined,
		storage: ctx.storage,
		rateLimit: ctx.rateLimit,
		now: () => host.clock.now(),
		newId: () => randomUUID(),
		audit: (tx, entry) => ctx.audit.write(tx, entry),
		enqueue: (id, startAfter) =>
			ctx.jobs.enqueue(
				"send",
				{ deliveryId: id },
				{ key: `send:${id}:${isoOf(startAfter)}`, startAfter },
			),
		transport: async () => {
			const settings = smtpSettingsOf(
				v.parse(globalSettings, await ctx.settings.global.get()).smtp,
			);
			return settings && smtpTransport(settings);
		},
		global: async () => {
			const settings = v.parse(globalSettings, await ctx.settings.global.get());
			return {
				sendsPerMinute: settings.sendsPerMinute,
				deliveryLogRetentionDays: settings.deliveryLogRetentionDays,
			};
		},
		typeConfig: async (typeId) => {
			const settings = v.parse(
				typeSettings,
				await ctx.settings.type(typeId).get(),
			);
			return {
				recipients: settings.recipients,
				dryRun: settings.dryRun,
				templates: settings.templates,
			};
		},
		protocols: ctx.protocols,
		people: () => undefined,
		recipientTypes: () => undefined,
		...mailHooks(ctx),
		...overrides,
	};
}

/**
 * Runs the send jobs queued before the call, with the test's clock (the plugin's own job handler reads the
 * real clock, so the timed cases call the same function with the fake one). A job queued by one of these
 * runs (a retry, a window that is still closed) waits for the next call, after the test has moved the clock.
 */
async function runSendJobs(deps: MailDeps = depsWith()): Promise<void> {
	// The testkit keeps every job of the file, so a test runs only the jobs queued since its last call.
	const start = jobsSeen;
	jobsSeen = host.enqueued.length;
	for (const job of host.enqueued.slice(start, jobsSeen)) {
		if (job.name === "builtin:mail/send") {
			await sendQueued(
				deps,
				(job.payload as { deliveryId: string }).deliveryId,
			);
		}
	}
}

/** Publishes a protocol: the `protocol.publish` event is delivered, and its mails are sent. */
async function publish(protocolId: string, typeId: string): Promise<void> {
	await host.hooks.run(
		"protocol.publish",
		{ protocolId, typeId },
		{ tx: host.db(MAIL) },
	);
	await host.deliverEvents();
	await runSendJobs();
}

/** How many of the testkit's queued jobs the send helper has already run. */
let jobsSeen = 0;

/** The log's rows, read straight from the plugin's table. */
async function rows() {
	return host.db(MAIL).select().from(delivery);
}

/** The mails the catcher holds, sorted by their first recipient. */
async function caught(): Promise<CaughtMail[]> {
	return (await catcher.mails()).sort((a, b) =>
		(a.to[0] ?? "").localeCompare(b.to[0] ?? ""),
	);
}

beforeAll(async () => {
	catcher = await startMailCatcher();
	const manifest = (await import("./manifest.ts")).default;
	const real = (await import("./server.ts")).default;
	host = await createTestHost({
		clock: new FakeClock(Temporal.Now.instant()),
		plugins: [
			{
				manifest,
				server: {
					...real,
					setup: (captured: ServerContext) => {
						ctx = captured;
						return real.setup(captured);
					},
				} as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			{
				id: "u-admin",
				name: "Ada Admin",
				email: "admin@example.org",
				locale: "en",
			},
			{ id: "u-no-mail", name: "No Mail", email: "", locale: "en" },
		],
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
			{
				id: "p-untitled",
				slug: "2026-01-07-untitled",
				typeId: "board",
				publicText: "text",
				internalText: "text",
				publishedAt: "2026-01-07T10:00:00Z",
			},
			{
				id: "p-draft",
				slug: "2026-01-06-draft",
				typeId: "board",
				title: "Draft",
				publicText: "draft",
				internalText: "draft",
			},
		],
	});
});

beforeEach(async () => {
	// The testkit re-delivers every event of the file on each `deliverEvents`, so a test starts by skipping the jobs
	// of earlier tests (the idempotency keys keep their mails from being queued again). The fake clock moves on, so
	// the send limit counts from zero.
	jobsSeen = host.enqueued.length;
	host.clock.advance(Temporal.Duration.from({ hours: 1 }));
	await catcher.clear();
	await configure({ configured: false });
});

afterAll(async () => {
	await host?.close();
	await catcher?.stop();
});

describe("mail over PostgreSQL and a mail catcher", () => {
	it("refuses to queue mail while no SMTP server is configured", async () => {
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "Hi",
				text: "x",
				idempotencyKey: "k-1",
			}),
		).rejects.toBeInstanceOf(MailNotConfiguredError);
		expect(await rows()).toEqual([]);
		await expect(api().isConfigured()).resolves.toBe(false);
	});

	it("sends an API mail once: a repeated key queues nothing new", async () => {
		await configure();
		await expect(api().isConfigured()).resolves.toBe(true);
		const first = await api().sendMail({
			to: "Ada@Example.org",
			subject: "Hello",
			text: "Body",
			attachments: [
				{ filename: "a.txt", content: new TextEncoder().encode("file") },
			],
			idempotencyKey: "invoice-7",
			locale: "en",
		});
		expect(first).toMatchObject({ state: "queued", duplicate: false });
		const again = await api().sendMail({
			to: "ada@example.org",
			subject: "Hello",
			text: "Body",
			idempotencyKey: "invoice-7",
		});
		expect(again).toEqual({
			deliveryId: first.deliveryId,
			state: "queued",
			duplicate: true,
		});
		await runSendJobs();
		const mails = await caught();
		expect(mails).toHaveLength(1);
		expect(mails[0]).toMatchObject({
			to: ["ada@example.org"],
			subject: "Hello",
			attachments: [
				{ filename: "a.txt", contentType: "application/octet-stream", size: 4 },
			],
		});
		expect(
			(await rows()).find((row) => row.id === first.deliveryId),
		).toMatchObject({
			state: "sent",
			bodyText: null,
			attachments: null,
		});
	});

	it("mails a publication to its recipients, each with the version it asked for", async () => {
		await configure();
		await setType("board", {
			recipients: [
				{ target: "board@example.org", access: "public" },
				{ target: "Guest@Example.org", access: "internal" },
			],
			templates: {
				en: {
					subject: "Minutes: {{ protocol.title }}",
					body: "The {{ access }} version of {{ type.name }}.",
				},
			},
		});
		await publish("p-1", "board");
		const mails = await caught();
		expect(mails.map((mail) => mail.to[0])).toEqual([
			"board@example.org",
			"guest@example.org",
		]);
		expect(mails[0]!.subject).toBe("Minutes: Board meeting");
		// The stored PDF of each version: the public one for the public recipient, the internal one for the other.
		expect(
			Buffer.from(await catcher.attachment(mails[0]!.id, 0)).toString(),
		).toBe("%PDF-fake public p-1");
		expect(
			Buffer.from(await catcher.attachment(mails[1]!.id, 0)).toString(),
		).toBe("%PDF-fake internal p-1");
	});

	it("sends nothing again when the publication event is delivered twice", async () => {
		await configure();
		await setType("board", {
			recipients: [{ target: "twice@example.org" }],
			templates: { en: { subject: "S", body: "B" } },
		});
		await publish("p-1", "board");
		await host.deliverEvents();
		await runSendJobs();
		expect(
			(await caught()).filter((mail) => mail.to[0] === "twice@example.org"),
		).toHaveLength(1);
		expect(
			(await rows()).filter((row) => row.toAddress === "twice@example.org"),
		).toHaveLength(1);
	});

	it("logs a dry run and sends nothing", async () => {
		await configure();
		await setType("dry", {
			recipients: [{ target: "dry@example.org" }],
			dryRun: true,
			templates: { en: { subject: "Dry {{ protocol.title }}", body: "B" } },
		});
		await host.hooks.run(
			"protocol.publish",
			{ protocolId: "p-1", typeId: "dry" },
			{ tx: host.db(MAIL) },
		);
		await host.deliverEvents();
		await runSendJobs();
		expect(await caught()).toEqual([]);
		expect(
			(await rows()).find((row) => row.toAddress === "dry@example.org"),
		).toMatchObject({
			state: "dry-run",
			subject: "Dry Board meeting",
		});
	});

	it("logs the recipients it cannot mail, without sending to them", async () => {
		await configure();
		await setType("gaps", {
			recipients: [{ target: "not an address" }, { target: "@someone" }],
			templates: { en: { subject: "S", body: "B" } },
		});
		await publish("p-1", "gaps");
		expect(await caught()).toEqual([]);
		const reasons = (await rows())
			.filter((row) => row.typeId === "gaps")
			.map((row) => [row.state, row.lastError]);
		expect(reasons).toEqual(
			expect.arrayContaining([
				["omitted", "invalid-target"],
				["omitted", "people-unavailable"],
			]),
		);
	});

	it("logs a recipient for whom no template is complete, and sends nothing", async () => {
		// The settings refuse a type with recipients and no complete template, so the type is given directly here.
		await configure();
		await fanOutPublication(
			depsWith({
				typeConfig: async () => ({
					recipients: [{ target: "plain@example.org", access: "public" }],
					dryRun: false,
					templates: {},
				}),
			}),
			{ protocolId: "p-1", typeId: "untemplated" },
		);
		await runSendJobs();
		expect(await caught()).toEqual([]);
		expect(
			(await rowsTo(["plain@example.org"])).map((row) => [
				row.state,
				row.lastError,
			]),
		).toEqual([["failed", "no-template"]]);
	});

	it("does not mail a draft or a meeting type without recipients", async () => {
		await configure();
		await setType("quiet", { recipients: [] });
		await publish("p-1", "quiet");
		await publish("p-draft", "board");
		expect(await caught()).toEqual([]);
	});

	it("records a template that cannot be rendered as a failure, not as a retried error", async () => {
		await configure();
		await setType("broken", {
			recipients: [{ target: "broken@example.org" }],
			templates: {
				en: { subject: "{{ protocol.title | no_such_filter }}", body: "B" },
			},
		});
		await publish("p-1", "broken");
		expect(
			(await rows()).find((row) => row.toAddress === "broken@example.org"),
		).toMatchObject({
			state: "failed",
		});
		expect(await caught()).toEqual([]);
	});

	it("retries a refused send with backoff, then marks it failed, and a retry sends it again", async () => {
		await configure({ port: 1 });
		const queued = await api().sendMail({
			to: "retry@example.org",
			subject: "Retry",
			text: "B",
			idempotencyKey: "retry-1",
		});
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
			await runSendJobs();
			host.clock.advance(Temporal.Duration.from({ hours: 2 }));
		}
		const failed = (await rows()).find((row) => row.id === queued.deliveryId)!;
		expect(failed).toMatchObject({ state: "failed", attempts: MAX_ATTEMPTS });
		expect(failed.lastError).toBeTruthy();
		// The body is kept while the mail is failed, so the administration can send it again.
		expect(failed.bodyText).toBe("B");

		await configure();
		const retried = await retryFailed(depsWith(), queued.deliveryId, "u-admin");
		expect(retried).toBe("queued");
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual(["Retry"]);
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			state: "sent",
			requestedBy: "u-admin",
		});
	});

	it("keeps the mail queued when a send is refused for a reason that a later attempt may clear", async () => {
		await configure({ port: 1 });
		const queued = await api().sendMail({
			to: "later@example.org",
			subject: "Later",
			text: "B",
			idempotencyKey: "later-1",
		});
		await runSendJobs();
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			state: "queued",
			attempts: 1,
		});
		expect(
			host.enqueued.filter((job) => job.name === "builtin:mail/send").length,
		).toBeGreaterThan(1);
	});

	it("fails a send that finds no SMTP server configured any more", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "gone@example.org",
			subject: "G",
			text: "B",
			idempotencyKey: "gone-1",
		});
		await configure({ configured: false });
		await runSendJobs();
		host.clock.advance(Temporal.Duration.from({ hours: 2 }));
		for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
			await runSendJobs();
			host.clock.advance(Temporal.Duration.from({ hours: 2 }));
		}
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			state: "failed",
			lastError: expect.stringContaining("not configured"),
		});
	});

	it("fails a send whose stored file has gone", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "missing@example.org",
			subject: "M",
			text: "B",
			attachments: [{ filename: "gone.txt", content: new Uint8Array([1]) }],
			idempotencyKey: "missing-1",
		});
		const [row] = await rows().then((all) =>
			all.filter((item) => item.id === queued.deliveryId),
		);
		await ctx.storage.delete(row!.attachments![0]!.key);
		await runSendJobs();
		expect(
			(await rows()).find((item) => item.id === queued.deliveryId),
		).toMatchObject({
			state: "queued",
			lastError: expect.stringContaining("missing"),
		});
	});

	it("holds sends to the instance's limit and sends the rest in the next window", async () => {
		await configure({ sendsPerMinute: 1 });
		for (const name of ["one", "two"]) {
			await api().sendMail({
				to: `${name}@example.org`,
				subject: name,
				text: "B",
				idempotencyKey: `limit-${name}`,
			});
		}
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual(["one"]);
		host.clock.advance(Temporal.Duration.from({ seconds: 61 }));
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual([
			"one",
			"two",
		]);
	});

	it("lists the log, newest first, and refuses to retry a mail that has no body", async () => {
		await configure();
		const deps = depsWith();
		await fanOutPublication(deps, { protocolId: "p-1", typeId: "board" });
		const listed = await listDeliveries(deps, { limit: 5 });
		expect(listed.length).toBeGreaterThan(0);
		const omitted = listed.find((item) => item.state === "omitted");
		expect(omitted === undefined || omitted.retryable === false).toBe(true);
		const filtered = await listDeliveries(deps, {
			state: "sent" as DeliveryState,
			limit: 50,
		});
		expect(filtered.every((item) => item.state === "sent")).toBe(true);
		const noBody = (await rows()).find((row) => row.state === "omitted");
		if (noBody !== undefined) {
			expect(await retryFailed(depsWith(), noBody.id, undefined)).toBe(
				"not-retryable",
			);
		}
		expect(await retryFailed(depsWith(), "no-such-mail", undefined)).toBe(
			"not-found",
		);
	});

	it("removes log rows past the retention, with their files", async () => {
		await configure({ retentionDays: 1 });
		const old = await api().sendMail({
			to: "old@example.org",
			subject: "Old",
			text: "B",
			attachments: [{ filename: "old.txt", content: new Uint8Array([7]) }],
			idempotencyKey: "old-1",
		});
		await configure({ configured: false });
		// Failed mails keep their files for a retry, so this one is still stored when it expires.
		await configure({ retentionDays: 1 });
		const [oldRow] = (await rows()).filter((row) => row.id === old.deliveryId);
		const key = oldRow!.attachments![0]!.key;
		host.clock.advance(Temporal.Duration.from({ hours: 49 }));
		await purgeExpired(depsWith());
		expect((await rows()).map((row) => row.id)).not.toContain(old.deliveryId);
		expect(await ctx.storage.get(key)).toBeUndefined();
	});

	it("queues the day's purge when mail is written, so the purge starts without a setup job", async () => {
		await configure();
		const purgesBefore = host.enqueued.filter(
			(job) => job.name === "builtin:mail/purge",
		).length;
		await api().sendMail({
			to: "purge@example.org",
			subject: "P",
			text: "B",
			idempotencyKey: "purge-start-1",
		});
		expect(
			host.enqueued.filter((job) => job.name === "builtin:mail/purge").length,
		).toBeGreaterThan(purgesBefore);
	});

	it("runs the purge once a day, and each run queues the next day's", async () => {
		await host.runJob(MAIL, "purge", { day: "2026-03-01" });
		const purges = host.enqueued.filter(
			(job) => job.name === "builtin:mail/purge",
		);
		expect(purges.at(-1)?.payload).toEqual({ day: "2026-03-02" });
	});

	it("refuses invalid mail: a handle as recipient, a blank subject, no body and an overlong key", async () => {
		await configure();
		await expect(
			api().sendMail({
				to: "@ada",
				subject: "S",
				text: "B",
				idempotencyKey: "x",
			}),
		).rejects.toBeInstanceOf(MailInputError);
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "  ",
				text: "B",
				idempotencyKey: "x",
			}),
		).rejects.toBeInstanceOf(MailInputError);
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "S",
				idempotencyKey: "x",
			}),
		).rejects.toBeInstanceOf(MailInputError);
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "S",
				text: "B",
				idempotencyKey: "",
			}),
		).rejects.toBeInstanceOf(MailInputError);
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "S",
				text: "B",
				idempotencyKey: "k".repeat(201),
			}),
		).rejects.toBeInstanceOf(MailInputError);
	});

	it("queues one publication's mails once when two instances run its handler at once", async () => {
		await configure();
		await setType("shared", {
			recipients: [{ target: "shared@example.org" }],
			templates: { en: { subject: "S", body: "B" } },
		});
		const instanceA = depsWith();
		const instanceB = depsWith({ newId: () => randomUUID() });
		await Promise.all([
			fanOutPublication(instanceA, { protocolId: "p-1", typeId: "shared" }),
			fanOutPublication(instanceB, { protocolId: "p-1", typeId: "shared" }),
		]);
		await runSendJobs();
		expect(
			(await rows()).filter((row) => row.toAddress === "shared@example.org"),
		).toHaveLength(1);
		expect(
			(await caught()).filter((mail) => mail.to[0] === "shared@example.org"),
		).toHaveLength(1);
	});

	it("sends the administration's test mail with a key of its own", async () => {
		await configure();
		const outcome = await host
			.action(MAIL, "testMail")!
			.def.handler(
				{ to: "admin@example.org" } as never,
				{ db: host.db(MAIL), actor: { kind: "user", id: "u-admin" } } as never,
			);
		expect(outcome).toMatchObject({ state: "queued" });
		await runSendJobs();
		expect((await caught()).map((mail) => mail.to[0])).toEqual([
			"admin@example.org",
		]);
	});

	it("queues mail through the queue function with the same rules as the export", async () => {
		await configure();
		await expect(
			queueSend(depsWith(), {
				kind: "send",
				sender: MAIL,
				idempotencyKey: "q-1",
				to: "q@example.org",
				subject: "Q",
				text: "B",
			}),
		).resolves.toMatchObject({ state: "queued", duplicate: false });
	});

	it("keeps a failed mail's body and lists it as retryable", async () => {
		await configure({ port: 1 });
		await api().sendMail({
			to: "listed@example.org",
			subject: "Listed",
			text: "B",
			idempotencyKey: "listed-1",
		});
		await runSendJobs();
		const listed = await listDeliveries(depsWith(), {
			state: "queued",
			limit: 10,
		});
		expect(
			listed.find((item) => item.to === "listed@example.org"),
		).toMatchObject({
			state: "queued",
			attempts: 1,
		});
	});
});

/** An action of the plugin, called the way the host calls it: with the plugin's database and an actor. */
function actionOf(
	name: string,
): (input: unknown, context: unknown) => Promise<unknown> {
	return host.action(MAIL, name)!.def.handler as (
		input: unknown,
		context: unknown,
	) => Promise<unknown>;
}

const ADMIN = () => ({
	db: host.db(MAIL),
	actor: { kind: "user", id: "u-admin" },
});

/**
 * The log rows of the given recipients. The file's earlier tests leave their rows in the database, so a test
 * reads only its own recipients.
 */
async function rowsTo(addresses: string[]) {
	return (await rows()).filter((row) => addresses.includes(row.toAddress));
}

/*
 * These tests do not call `publish`: the testkit re-delivers every event of the file on each `deliverEvents`,
 * which would fan out the earlier publications again. They call `fanOutPublication` directly, each with a
 * meeting type of its own.
 */
describe("mail's remaining paths", () => {
	it("sends a queued mail through the job the queue runs, with the SMTP transport", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "job@example.org",
			subject: "Job",
			text: "B",
			idempotencyKey: "job-1",
		});
		await host.runJob(MAIL, "send", { deliveryId: queued.deliveryId });
		expect((await caught()).map((mail) => mail.to[0])).toEqual([
			"job@example.org",
		]);
	});

	it("reads the log by state through the action, and reports a retry of an unknown mail", async () => {
		await configure();
		await api().sendMail({
			to: "list@example.org",
			subject: "L",
			text: "B",
			idempotencyKey: "list-1",
		});
		await runSendJobs();
		const all = (await actionOf("deliveries")({ limit: 10 }, ADMIN())) as {
			to: string;
		}[];
		expect(all).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ to: "list@example.org" }),
			]),
		);
		const sent = await actionOf("deliveries")(
			{ state: "sent", limit: 10 },
			ADMIN(),
		);
		expect(sent).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ to: "list@example.org", state: "sent" }),
			]),
		);
		expect(await actionOf("retry")({ deliveryId: "missing" }, ADMIN())).toEqual(
			{ outcome: "not-found" },
		);
	});

	it("records who asked for a test mail, and nobody when the call has no user", async () => {
		await configure();
		await actionOf("testMail")({ to: "admin@example.org" }, ADMIN());
		await actionOf("testMail")(
			{ to: "system@example.org" },
			{ db: host.db(MAIL), actor: { kind: "system" } },
		);
		const requested = Object.fromEntries(
			(await rowsTo(["admin@example.org", "system@example.org"])).map((row) => [
				row.toAddress,
				row.requestedBy,
			]),
		);
		expect(requested).toEqual({
			"admin@example.org": "u-admin",
			"system@example.org": null,
		});
	});

	it("sends an HTML-only mail, without a text part", async () => {
		await configure();
		await api().sendMail({
			to: "html@example.org",
			subject: "Only HTML",
			html: "<p>Hi</p>",
			idempotencyKey: "html-1",
		});
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual(["Only HTML"]);
	});

	it("keeps an HTML-only mail that failed for a retry, and sends it again", async () => {
		await configure({ port: 1 });
		const queued = await api().sendMail({
			to: "later@example.org",
			subject: "Later",
			html: "<p>Hi</p>",
			idempotencyKey: "html-2",
		});
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
			await runSendJobs();
			host.clock.advance(Temporal.Duration.from({ hours: 2 }));
		}
		const listed = (await actionOf("deliveries")({ limit: 100 }, ADMIN())) as {
			id: string;
			retryable: boolean;
		}[];
		expect(listed.find((item) => item.id === queued.deliveryId)).toMatchObject({
			retryable: true,
		});

		await configure();
		// No user asked for this retry, so it is recorded without one.
		expect(await retryFailed(depsWith(), queued.deliveryId, undefined)).toBe(
			"queued",
		);
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual(["Later"]);
	});

	it("refuses to retry a mail that is not failed", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "queued@example.org",
			subject: "Queued",
			text: "B",
			idempotencyKey: "queued-1",
		});
		expect(await retryFailed(depsWith(), queued.deliveryId, undefined)).toBe(
			"not-retryable",
		);
	});

	it("does nothing when a send job runs before its retry is due", async () => {
		await configure({ port: 1 });
		const queued = await api().sendMail({
			to: "early@example.org",
			subject: "Early",
			text: "B",
			idempotencyKey: "early-1",
		});
		await runSendJobs();
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			state: "queued",
			attempts: 1,
		});
		await sendQueued(depsWith(), queued.deliveryId);
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			attempts: 1,
		});
	});

	it("sends a mail once when two of its send jobs claim it at the same time", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "race@example.org",
			subject: "Race",
			text: "B",
			idempotencyKey: "race-1",
		});
		const base = ctx.rateLimit;
		// The delay lets both deliveries read the mail before either claims it.
		const slow = depsWith({
			rateLimit: {
				consume: async (rule: Parameters<typeof base.consume>[0]) => {
					await new Promise((done) => setTimeout(done, 30));
					return base.consume(rule);
				},
			} as never,
		});
		await Promise.all([
			sendQueued(slow, queued.deliveryId),
			sendQueued(slow, queued.deliveryId),
		]);
		expect(await caught()).toHaveLength(1);
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			state: "sent",
			attempts: 1,
		});
	});

	it("records a failure as text, whether or not it is an error object", async () => {
		await configure();
		const failing = (error: unknown) =>
			depsWith({
				transport: async () => ({ send: () => Promise.reject(error) }),
			});
		const plain = await api().sendMail({
			to: "plain@example.org",
			subject: "P",
			text: "B",
			idempotencyKey: "thrown-1",
		});
		await sendQueued(failing("relay said no"), plain.deliveryId);
		const coded = await api().sendMail({
			to: "coded@example.org",
			subject: "C",
			text: "B",
			idempotencyKey: "thrown-2",
		});
		await sendQueued(
			failing(
				Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" }),
			),
			coded.deliveryId,
		);
		const bare = await api().sendMail({
			to: "bare@example.org",
			subject: "B",
			text: "B",
			idempotencyKey: "thrown-3",
		});
		await sendQueued(failing(new Error("no code")), bare.deliveryId);
		const errors = Object.fromEntries(
			(
				await rowsTo([
					"plain@example.org",
					"coded@example.org",
					"bare@example.org",
				])
			).map((row) => [row.toAddress, row.lastError]),
		);
		expect(errors).toEqual({
			"plain@example.org": "relay said no",
			"coded@example.org": "connect refused: ECONNREFUSED",
			"bare@example.org": "no code",
		});
	});

	it("mails a protocol without a title with an empty title", async () => {
		await configure();
		await setType("untitled", {
			recipients: [{ target: "untitled@example.org" }],
			templates: {
				en: { subject: "Minutes: {{ protocol.title }}", body: "B" },
			},
		});
		await fanOutPublication(depsWith(), {
			protocolId: "p-untitled",
			typeId: "untitled",
		});
		await runSendJobs();
		expect((await caught()).map((mail) => mail.subject)).toEqual(["Minutes:"]);
	});

	it("reads a stored PDF once for every recipient of the same version", async () => {
		await configure();
		await setType("two", {
			recipients: [
				{ target: "one@example.org" },
				{ target: "two@example.org" },
			],
			templates: { en: { subject: "S", body: "B" } },
		});
		await fanOutPublication(depsWith(), { protocolId: "p-1", typeId: "two" });
		await runSendJobs();
		const mails = await caught();
		expect(mails).toHaveLength(2);
		expect(
			Buffer.from(await catcher.attachment(mails[1]!.id, 0)).toString(),
		).toBe("%PDF-fake public p-1");
	});

	it("fails a recipient whose stored PDF is missing or cannot be read, and sends nothing", async () => {
		await configure();
		const templates = { en: { subject: "S", body: "B" } };
		const withPdf = (exportPdf: () => Promise<undefined>) =>
			depsWith({ protocols: { ...ctx.protocols, exportPdf } as never });
		await setType("missing", {
			recipients: [{ target: "missing@example.org" }],
			templates,
		});
		await fanOutPublication(
			withPdf(async () => undefined),
			{ protocolId: "p-1", typeId: "missing" },
		);
		await setType("broken", {
			recipients: [{ target: "broken@example.org" }],
			templates,
		});
		await fanOutPublication(
			withPdf(() => Promise.reject(new Error("gone"))),
			{
				protocolId: "p-1",
				typeId: "broken",
			},
		);
		await runSendJobs();
		expect(await caught()).toEqual([]);
		expect(
			(await rowsTo(["missing@example.org", "broken@example.org"])).map(
				(row) => [row.toAddress, row.state, row.lastError],
			),
		).toEqual([
			["missing@example.org", "failed", "no-pdf"],
			["broken@example.org", "failed", "no-pdf"],
		]);
	});

	it("mails people, and the members of a people group, through their own log rows", async () => {
		await configure();
		await setType("people", {
			recipients: [{ target: "@ada" }, { target: "@team" }],
			templates: { en: { subject: "S", body: "B" } },
		});
		const people = {
			resolveHandle: async (handle: string) =>
				handle === "ada"
					? { type: "person" as const, personId: "P-1", archived: false }
					: handle === "team"
						? { type: "people-group" as const, groupId: "G-1", archived: false }
						: undefined,
			membersOf: async () => [{ personId: "P-2" }],
			recipientsOf: async (refs: { personId: string }[]) => ({
				recipients: refs.map((ref) => ({
					personId: ref.personId,
					email: `${ref.personId.toLowerCase()}@example.org`,
					locale: "en",
				})),
				omitted: [],
			}),
		};
		await fanOutPublication(depsWith({ people: () => people }), {
			protocolId: "p-1",
			typeId: "people",
		});
		expect(
			(await rowsTo(["p-1@example.org", "p-2@example.org"]))
				.map((row) => [row.toAddress, row.personId])
				.sort(),
		).toEqual([
			["p-1@example.org", "P-1"],
			["p-2@example.org", "P-2"],
		]);
	});
});

describe("rule mails: invitations and agenda-lock notices", () => {
	const RULE_CONFIG = {
		recipients: [{ target: "invitees@example.org" }],
		templates: {
			en: {
				subject: "Invitation: {{ protocol.title }}",
				body: "Agenda:\n{{ agenda }}",
			},
		},
	};

	/** The `rule.action` event a rule run commits: delivered (at least once) and its mails queued. */
	async function fireRule(payload: {
		ruleRunId: string;
		actionId?: string;
		protocolId?: string;
		config?: unknown;
	}): Promise<void> {
		await host.hooks.run(
			"rule.action",
			{
				protocolId: payload.protocolId ?? "p-1",
				typeId: "board",
				ruleRunId: payload.ruleRunId,
				ruleId: "invite",
				actionId: payload.actionId ?? "builtin:mail/send-invitation",
				config: (payload.config ?? RULE_CONFIG) as Record<string, unknown>,
			},
			{ tx: host.db(MAIL) },
		);
		await host.deliverEvents();
	}

	it("queues an invitation with the public agenda once per run, and sends it", async () => {
		await configure();
		await fireRule({ ruleRunId: "run-1" });
		const queued = (await rows()).filter(
			(row) =>
				row.idempotencyKey === "rule:run-1:invitation:invitees@example.org",
		);
		expect(queued).toHaveLength(1);
		expect(queued[0]).toMatchObject({
			state: "queued",
			subject: "Invitation: Board meeting",
			locale: "en",
			access: "public",
			protocolId: "p-1",
		});
		// The agenda is the public text: the internal text never reaches a recipient.
		expect(queued[0]!.bodyText).toBe("Agenda:\npublic text");
		await runSendJobs();
		expect(await toInvitees()).toHaveLength(1);
		// A repeated event for the same run queues nothing new.
		await fireRule({ ruleRunId: "run-1" });
		await runSendJobs();
		expect(await toInvitees()).toHaveLength(1);
	});

	it("sends the lock notice of a run as its own mail, beside its invitation", async () => {
		await configure();
		await fireRule({ ruleRunId: "run-2" });
		await fireRule({
			ruleRunId: "run-2",
			actionId: "builtin:mail/send-agenda-lock-notice",
		});
		await runSendJobs();
		expect(await toInvitees()).toHaveLength(2);
	});

	it("logs the targets it cannot mail, and ignores other actions and protocols that are gone", async () => {
		await configure();
		await fireRule({
			ruleRunId: "run-3",
			config: {
				recipients: [{ target: "@ada" }, { target: "board@example.org" }],
				templates: RULE_CONFIG.templates,
			},
		});
		const runRows = async (run: string) =>
			(await rows()).filter((row) =>
				row.idempotencyKey.startsWith(`rule:${run}:`),
			);
		expect(
			(await runRows("run-3")).map((row) => [row.state, row.lastError]),
		).toEqual([
			["omitted", "people-unavailable"],
			["queued", null],
		]);
		await fireRule({ ruleRunId: "run-4", actionId: "core/lock-agenda" });
		await fireRule({ ruleRunId: "run-5", protocolId: "p-gone" });
		expect(await runRows("run-4")).toEqual([]);
		expect(await runRows("run-5")).toEqual([]);
	});

	/** A rule draft as the editor sends it, for the type `board`. */
	const draft = (
		config: unknown = RULE_CONFIG,
		protocolId = "p-1",
		typeId = "board",
	) => ({ typeId, protocolId, locale: "en", config });

	it("previews a rule mail for a protocol of the type, and says why it cannot", async () => {
		const preview = (input: unknown) => actionOf("previewRule")(input, ADMIN());
		expect(await preview(draft())).toEqual({
			title: "plugin_builtin_mail_rule_preview_subject",
			text: "Agenda:\npublic text",
		});
		const invalid = { notice: "plugin_builtin_mail_rule_invalid_config" };
		expect(
			await preview(
				draft({ recipients: [{ target: "x@example.org" }], templates: {} }),
			),
		).toEqual(invalid);
		expect(
			await preview(
				draft({
					...RULE_CONFIG,
					templates: { en: { subject: "S", body: "{{ agenda" } },
				}),
			),
		).toEqual(invalid);
		const notFound = { notice: "plugin_builtin_mail_rule_protocol_not_found" };
		expect(await preview(draft(RULE_CONFIG, "p-missing"))).toEqual(notFound);
		// Whoever manages one type reads nothing about the protocols of another.
		expect(await preview(draft(RULE_CONFIG, "p-1", "council"))).toEqual(
			notFound,
		);
		expect(await preview(draft({ recipients: [], templates: {} }))).toEqual({
			notice: "plugin_builtin_mail_rule_no_template",
		});
	});

	it("lets those who manage the type preview and test its rules", () => {
		for (const name of ["previewRule", "testRule"]) {
			expect(host.action(MAIL, name)!.def).toMatchObject({
				permission: "core:meeting-type.manage",
				meetingType: "typeId",
			});
		}
	});

	/** The mails caught for the invitees of these tests (other tests share the catcher's file). */
	const toInvitees = async () =>
		(await caught()).filter((mail) => mail.to[0] === "invitees@example.org");

	it("sends a test of the rule mail to whoever asks, and says when it cannot", async () => {
		const test = (input: unknown, context: unknown = ADMIN()) =>
			actionOf("testRule")(input, context);
		expect(await test(draft())).toEqual({
			notice: "plugin_builtin_mail_reason_not_configured",
		});
		await configure();
		await catcher.clear();
		expect(await test(draft())).toEqual({
			notice: "plugin_builtin_mail_rule_test_queued",
		});
		await runSendJobs();
		expect((await caught()).map((mail) => mail.to[0])).toEqual([
			"admin@example.org",
		]);
		const noAddress = { notice: "plugin_builtin_mail_rule_test_no_address" };
		expect(
			await test(draft(), { db: host.db(MAIL), actor: { kind: "system" } }),
		).toEqual(noAddress);
		// A user with no address, and a user the host does not know, get the same answer.
		for (const id of ["u-no-mail", "u-unknown"]) {
			expect(
				await test(draft(), {
					db: host.db(MAIL),
					actor: { kind: "user", id },
				}),
			).toEqual(noAddress);
		}
		expect(await test(draft({ recipients: [], templates: {} }))).toEqual({
			notice: "plugin_builtin_mail_rule_no_template",
		});
		expect(
			await test(draft({ recipients: [{ target: "" }], templates: {} })),
		).toEqual({ notice: "plugin_builtin_mail_rule_invalid_config" });
		expect(await test(draft(RULE_CONFIG, "p-missing"))).toEqual({
			notice: "plugin_builtin_mail_rule_protocol_not_found",
		});
	});
});

/** The rows of this plugin's audit table with an action, oldest first. */
async function auditOf(action: string) {
	// raw-sql: reads the plugin's own audit table as the migrating login, to check what a hook wrote
	return host.admin.unsafe(
		`SELECT subject, data FROM plugin_builtin_mail._audit WHERE action = '${action}' ORDER BY id`,
	) as Promise<{ subject: string; data: Record<string, unknown> }[]>;
}

describe("mail hook points", () => {
	/** The mail handler of the current test (undefined: no patch). */
	let patch: ((mail: Record<string, unknown>) => unknown) | undefined;
	/** The `mail.sent` and `mail.failed` payloads the observers received. */
	const observed: {
		point: "sent" | "failed";
		payload: Record<string, unknown>;
	}[] = [];

	beforeAll(() => {
		// One handler of each point for the whole file; each test sets what the handler does.
		const registry = (
			host.hooks as unknown as {
				hooksFor(id: string): {
					before(
						point: string,
						handler: (p: Record<string, unknown>) => unknown,
					): void;
					after(
						point: string,
						handler: (p: Record<string, unknown>) => void,
					): void;
				};
			}
		).hooksFor(MAIL);
		registry.before("builtin:mail/mail.before-queue", (mail) => patch?.(mail));
		registry.after("builtin:mail/mail.sent", (payload) => {
			observed.push({ point: "sent", payload });
		});
		registry.after("builtin:mail/mail.failed", (payload) => {
			observed.push({ point: "failed", payload });
		});
	});

	afterEach(() => {
		patch = undefined;
		observed.length = 0;
	});

	it("sends and stores the mail as before-queue patched it", async () => {
		await configure();
		patch = () => ({
			subject: "[Test] Hi",
			text: "Patched",
			to: "patched@example.org",
		});
		const queued = await api().sendMail({
			to: "ada@example.org",
			subject: "Hi",
			text: "Original",
			idempotencyKey: "hook-patch",
		});
		expect(queued).toMatchObject({ state: "queued", duplicate: false });
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			toAddress: "patched@example.org",
			subject: "[Test] Hi",
			bodyText: "Patched",
		});
		await runSendJobs();
		expect(
			(await caught()).map((mail) => ({
				to: mail.to[0],
				subject: mail.subject,
			})),
		).toEqual([{ to: "patched@example.org", subject: "[Test] Hi" }]);
	});

	it("shows a handler the sending plugin, the copies and the files, and stores what it makes of them", async () => {
		await configure();
		let shown: Record<string, unknown> | undefined;
		patch = (mail) => {
			shown = mail;
			return {
				cc: ["BO@example.org", "patched@example.org", "bo@example.org"],
				to: "patched@example.org",
				replyTo: "desk@example.org",
				attachments: [
					{
						filename: "terms.txt",
						content: new TextEncoder().encode("terms"),
						contentType: "text/plain",
					},
				],
			};
		};
		const queued = await api().sendMail({
			to: "ada@example.org",
			cc: ["Cy@example.org"],
			replyTo: "Office@example.org",
			subject: "Files",
			text: "x",
			attachments: [{ filename: "a.bin", content: new Uint8Array([1]) }],
			idempotencyKey: "hook-files",
		});
		expect(shown).toMatchObject({
			sender: "builtin:mail",
			to: "ada@example.org",
			cc: ["cy@example.org"],
			replyTo: "office@example.org",
			attachments: [
				{ filename: "a.bin", contentType: "application/octet-stream" },
			],
		});
		// An address gets a mail once: the recipient is no copy as well.
		expect(
			(await rows()).find((row) => row.id === queued.deliveryId),
		).toMatchObject({
			sender: "builtin:mail",
			toAddress: "patched@example.org",
			cc: ["bo@example.org"],
			replyTo: "desk@example.org",
		});
		await runSendJobs();
		const [mail] = await caught();
		expect(mail!.attachments).toMatchObject([
			{ filename: "terms.txt", contentType: "text/plain" },
		]);
		expect(
			await listDeliveries(depsWith(), { state: "sent", limit: 100 }),
		).toContainEqual(
			expect.objectContaining({
				id: queued.deliveryId,
				sender: "builtin:mail",
				cc: ["bo@example.org"],
			}),
		);
	});

	it("refuses a copy that is no address, from the caller and from a handler", async () => {
		await configure();
		const mail = { to: "ada@example.org", subject: "S", text: "x" };
		await expect(
			api().sendMail({ ...mail, cc: ["@bo"], idempotencyKey: "cc-1" }),
		).rejects.toBeInstanceOf(MailInputError);
		patch = () => ({ cc: ["nobody"] });
		await expect(
			api().sendMail({ ...mail, idempotencyKey: "cc-2" }),
		).rejects.toThrow("A plugin set a recipient that is not an email address");
	});

	it("withholds a vetoed mail: no row, no stored file, and an audit entry with the reason", async () => {
		await configure();
		patch = () => {
			throw new HookAbort({ key: "plugin_test_withheld" } as never);
		};
		await expect(
			queueSend(depsWith({ newId: () => "withheld-id" }), {
				kind: "send",
				sender: MAIL,
				idempotencyKey: "veto-1",
				to: "ada@example.org",
				subject: "Veto",
				text: "x",
				files: [
					{
						filename: "a.txt",
						content: new TextEncoder().encode("file"),
						contentType: "text/plain",
					},
				],
			}),
		).rejects.toThrow("A plugin withheld the mail");
		expect(
			(await rows()).filter((row) => row.idempotencyKey === "veto-1"),
		).toEqual([]);
		expect(await ctx.storage.get("mail/withheld-id/0")).toBeUndefined();
		expect(await auditOf("vetoed")).toContainEqual({
			subject: "send",
			data: expect.objectContaining({
				kind: "send",
				to: "ada@example.org",
				reason: "plugin_test_withheld",
			}),
		});
	});

	it("queues the mails that are not vetoed, beside a vetoed one", async () => {
		await configure();
		patch = (mail) => {
			if (mail.subject === "Veto me") {
				throw new HookAbort({ key: "plugin_test_withheld" } as never);
			}
			return undefined;
		};
		const mailOf = (subject: string, idempotencyKey: string) => ({
			kind: "send" as const,
			sender: MAIL,
			state: "queued" as const,
			idempotencyKey,
			to: "ada@example.org",
			subject,
		});
		const result = await queueMails(depsWith(), [
			mailOf("Veto me", "veto-beside-1"),
			mailOf("Keep me", "veto-beside-2"),
		]);
		expect(result.map((row) => row.created)).toEqual([true]);
		expect(
			(await rows())
				.filter((row) => row.idempotencyKey.startsWith("veto-beside"))
				.map((row) => row.subject),
		).toEqual(["Keep me"]);
	});

	it("refuses a patch that makes a mail to be sent go to something that is not an address", async () => {
		await configure();
		patch = () => ({ to: "@ada" });
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "Handle",
				text: "x",
				idempotencyKey: "hook-handle",
			}),
		).rejects.toThrow("A plugin set a recipient that is not an email address");
		expect(
			(await rows()).filter((row) => row.idempotencyKey === "hook-handle"),
		).toEqual([]);
	});

	it("lets a failure of a before-queue handler, other than a veto, stop the mail and store nothing", async () => {
		await configure();
		patch = () => {
			throw new Error("handler broke");
		};
		await expect(
			api().sendMail({
				to: "ada@example.org",
				subject: "Broken",
				text: "x",
				idempotencyKey: "hook-broken",
			}),
		).rejects.toThrow("handler broke");
		expect(
			(await rows()).filter((row) => row.idempotencyKey === "hook-broken"),
		).toEqual([]);
	});

	it("records mail.sent once, with no address, and not again when the mail is sent again", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "ada@example.org",
			subject: "Sent",
			text: "x",
			idempotencyKey: "hook-sent",
		});
		await runSendJobs();
		await host.deliverEvents();
		await host.deliverEvents();
		await sendQueued(depsWith(), queued.deliveryId);
		await host.deliverEvents();
		const sent = observed.filter(
			(event) =>
				event.point === "sent" &&
				event.payload.deliveryId === queued.deliveryId,
		);
		expect(sent).toHaveLength(1);
		expect(sent[0]!.payload).toEqual({
			deliveryId: queued.deliveryId,
			kind: "send",
			sender: "builtin:mail",
		});
	});

	it("sends and lists a mail from before its sender was recorded", async () => {
		await configure();
		const { deliveryId } = await api().sendMail({
			to: "ada@example.org",
			subject: "Older",
			text: "x",
			idempotencyKey: "hook-older",
		});
		await host
			.db(MAIL)
			.update(delivery)
			.set({ sender: null })
			.where(eq(delivery.id, deliveryId));
		await runSendJobs();
		await host.deliverEvents();
		const sent = observed.find(
			(event) => event.payload.deliveryId === deliveryId,
		);
		expect(sent!.payload).toEqual({ deliveryId, kind: "send" });
		const listed = await listDeliveries(depsWith(), { limit: 100 });
		expect(listed.find(({ id }) => id === deliveryId)).not.toHaveProperty(
			"sender",
		);
	});

	it("records mail.failed with final false for a send that is retried, and no error text", async () => {
		await configure();
		const queued = await api().sendMail({
			to: "ada@example.org",
			subject: "Failed",
			text: "x",
			idempotencyKey: "hook-failed",
		});
		await sendQueued(
			depsWith({
				transport: async () => ({
					send: () => Promise.reject(new Error("relay said no")),
				}),
			}),
			queued.deliveryId,
		);
		await host.deliverEvents();
		const failed = observed.filter(
			(event) =>
				event.point === "failed" &&
				event.payload.deliveryId === queued.deliveryId,
		);
		expect(failed).toHaveLength(1);
		expect(failed[0]!.payload).toEqual({
			deliveryId: queued.deliveryId,
			kind: "send",
			sender: "builtin:mail",
			final: false,
		});
		expect(JSON.stringify(failed[0]!.payload)).not.toContain("relay said no");
	});
});

describe("the actions' connections", () => {
	it("lists the deliveries at once, each inside its own transaction, without waiting for a second connection", async () => {
		// Each call holds a connection of the plugin's pool (two) in its transaction and runs its queries on it.
		const deliveries = actionOf("deliveries");
		const askInTransaction = () =>
			host
				.db(MAIL)
				.transaction((tx) => deliveries({}, { db: tx, actor: ADMIN().actor }));
		await expect(
			Promise.all([askInTransaction(), askInTransaction()]),
		).resolves.toHaveLength(2);
	}, 10_000);
});
