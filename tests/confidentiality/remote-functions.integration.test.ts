/*
 * The remote functions of the confidentiality matrix. The matrix's browser runs do not submit forms, so every
 * remote function of the topics below is called here, directly, as each reader level: anonymous, public (a
 * member), internal (a board member), editorial (an editor) and admin. A reader without internal access must
 * get no internal marker from any reply, a refusal included. The editor and the admin must get replies the
 * validation accepts, so the calls are not refused before they reach their handler. Every export of the six
 * remote files must be called here; the test reads the exports from the files, so a new function fails it.
 */
import * as Y from "@y/y";
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { startJobs, stopJobs } from "#lib/server/jobs/index.ts";
import { startStorage, stopStorage } from "#lib/server/storage/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType, user } from "#lib/server/db/schema/index.ts";
import { appendUpdateIn } from "#lib/server/collab/index.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { loadDocument } from "#lib/server/protocol-access/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import * as attachments from "#lib/remote/attachments.remote.ts";
import * as history from "#lib/remote/history.remote.ts";
import * as meetingTypes from "#lib/remote/meeting-types.remote.ts";
import * as protocols from "#lib/remote/protocols.remote.ts";
import * as seo from "#lib/remote/seo.remote.ts";
import * as webhooks from "#lib/remote/webhooks.remote.ts";
import { configFor } from "../helpers/db.ts";
import { noHooks } from "../helpers/hooks.ts";
import { useLocale } from "../helpers/i18n.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { callRemote, submitForm } from "../helpers/remote-functions.ts";
import { ALL_INTERNAL_MARKERS, SOURCE_FIXTURE } from "./fixtures.ts";

vi.mock("$app/server", () => import("../helpers/app-server.ts"));
// The handlers read the instance configuration; the tests give them the test database's.
const { current } = vi.hoisted(() => ({
	current: { config: undefined as unknown },
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => current.config }));
// Only the room refresh is replaced; the append itself is the real one.
const { notifyOpenRooms } = vi.hoisted(() => ({ notifyOpenRooms: vi.fn() }));
vi.mock("#lib/server/collab/index.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("#lib/server/collab/index.ts")>()),
	notifyOpenRooms,
}));
// The sandbox has no DNS: webhook addresses resolve to a public address.
vi.mock("#lib/server/webhooks/deps.ts", () => ({
	webhookDeps: () => ({
		settingsKey: new Uint8Array(32).fill(4),
		policy: NO_OUTBOUND_POLICY,
		jobs: { enqueue: async () => "job" },
		resolve: async () => [{ address: "93.184.216.34", family: 4 }],
	}),
}));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

/** A signed-in reader's locals, as the hooks set them. */
function person(id: string, name: string, groups: string[]) {
	return {
		user: {
			id,
			name,
			email: `${name.toLowerCase()}@example.org`,
			locale: "en",
			groups: new Set(groups),
		},
		session: { id: `session-${name.toLowerCase()}` },
		i18n: { locale: "en" },
	};
}

const LEVELS = {
	anonymous: {},
	public: person("00000000-0000-4000-8000-0000000000a1", "Mia", ["member"]),
	internal: person("00000000-0000-4000-8000-0000000000b1", "Bo", [
		"member",
		"readers",
	]),
	editorial: person("00000000-0000-4000-8000-0000000000c1", "Edna", [
		"member",
		"editors",
	]),
	admin: person("00000000-0000-4000-8000-0000000000d1", "Ada", ["admin"]),
} as const;
type Level = keyof typeof LEVELS;
const LEVEL_NAMES = Object.keys(LEVELS) as Level[];
/** The levels without internal access: no internal marker may reach them. */
const MAY_NOT_SEE: readonly Level[] = ["anonymous", "public"];

/** Ids of the seeded data, set in `beforeAll`. */
const seeded = {
	typeId: "",
	spareTypeId: "",
	protocolId: "",
	spareProtocolId: "",
	endpointId: "",
	deleteEndpointId: "",
};

async function newProtocol(typeId: string, date: string) {
	return transaction((tx) =>
		createProtocol(
			tx,
			{ typeId, date: Temporal.PlainDate.from(date), startNow: false },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
}

/** Appends the text of the shared fixture, with an internal part in every form of scope, to a protocol. */
async function writeText(id: string) {
	const { doc } = await loadDocument(db(), id);
	const before = Y.encodeStateVector(doc);
	(doc.get("source") as { insert(at: number, text: string): void }).insert(
		0,
		SOURCE_FIXTURE,
	);
	await transaction((tx) =>
		appendUpdateIn(tx, id, Y.encodeStateAsUpdate(doc, before), {
			kind: "system",
		}),
	);
}

beforeAll(async () => {
	current.config = config;
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	await db()
		.insert(user)
		.values(
			Object.values(LEVELS)
				.filter((level): level is ReturnType<typeof person> => "user" in level)
				.map(({ user: u }) => ({
					id: u.id,
					name: u.name,
					email: u.email,
					locale: "en",
				})),
		);
	const types = await db()
		.insert(meetingType)
		.values([
			{ name: "Matrix board", shortName: "Mboard" },
			{ name: "Matrix spare", shortName: "Mspare" },
		])
		.returning({ id: meetingType.id });
	seeded.typeId = types[0]!.id;
	seeded.spareTypeId = types[1]!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			seeded.typeId,
			{
				public: ["member"],
				internal: ["readers"],
				editorial: ["editors"],
				manage: [],
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	const protocol = await newProtocol(seeded.typeId, "2026-12-24");
	seeded.protocolId = protocol.id;
	await writeText(protocol.id);
	const spare = await newProtocol(seeded.typeId, "2026-12-27");
	seeded.spareProtocolId = spare.id;
	await writeText(spare.id);
	// The admin creates two endpoints: one the calls use, one that the deletion removes.
	const admin = LEVELS.admin;
	const adminCall = { locals: admin as never, database: db() };
	await submitForm(
		webhooks.createWebhook,
		{
			url: "https://hooks.example.org/matrix",
			events: ["protocol.created"],
			enabled: false,
		},
		adminCall,
	);
	await submitForm(
		webhooks.createWebhook,
		{
			url: "https://hooks.example.org/delete",
			events: ["protocol.created"],
			enabled: false,
		},
		adminCall,
	);
	const endpoints = await callRemote<{ id: string; url: string }[]>(
		webhooks.webhookEndpoints,
		undefined,
		adminCall,
	);
	seeded.endpointId = endpoints.find((e) => e.url.endsWith("/matrix"))!.id;
	seeded.deleteEndpointId = endpoints.find((e) =>
		e.url.endsWith("/delete"),
	)!.id;
});

afterAll(async () => {
	stopPermissions();
	await stopJobs();
	await stopStorage();
	await stopBus();
	await stopDatabase();
});

/** What a call replied, as text: its result, its redirect, its refusal or its issues. */
async function replyOf(
	run: () => Promise<unknown>,
): Promise<{ text: string; code?: string }> {
	try {
		const result = await run();
		return { text: JSON.stringify(result ?? null) };
	} catch (thrown) {
		if (isRedirect(thrown)) return { text: `redirect ${thrown.location}` };
		if (isHttpError(thrown)) {
			return {
				text: `${thrown.status} ${JSON.stringify(thrown.body)}`,
				code: thrown.body.code,
			};
		}
		const message = thrown instanceof Error ? thrown.message : String(thrown);
		return { text: `error ${message}`, code: "unexpected" };
	}
}

type Call = {
	/** The file and export, as `file.export`: the coverage check reads the exports of the files. */
	name: string;
	run: (locals: Record<string, unknown>) => Promise<unknown>;
};

const randomId = () => crypto.randomUUID();

/** Every remote function of the six files, with an input the validation accepts for the seeded data. */
function callsFor(): Call[] {
	const query =
		<T>(remote: object, input?: unknown) =>
		(locals: Record<string, unknown>) =>
			callRemote<T>(remote as never, input, {
				locals: locals as never,
				database: db(),
			});
	const form =
		(remote: object, data: Record<string, unknown>) =>
		(locals: Record<string, unknown>) =>
			submitForm(remote, data, { locals: locals as never, database: db() });
	const { protocolId, typeId, spareTypeId, endpointId, deleteEndpointId } =
		seeded;
	return [
		{
			name: "attachments.remove",
			run: form(attachments.remove, { protocolId, attachmentId: randomId() }),
		},
		{
			name: "attachments.saveLimits",
			run: form(attachments.saveLimits, {
				maxMegabytes: "10",
				mimeTypes: "image/png",
			}),
		},
		{
			name: "history.name",
			run: form(history.name, { protocolId, label: "Matrix checkpoint" }),
		},
		{
			name: "history.restore",
			run: form(history.restore, { protocolId, versionId: randomId() }),
		},
		{
			name: "meeting-types.create",
			run: form(meetingTypes.create, {
				name: "Matrix created",
				shortName: "Mcreated",
			}),
		},
		{
			name: "meeting-types.saveSettings",
			run: form(meetingTypes.saveSettings, {
				id: typeId,
				name: "Matrix board",
				shortName: "Mboard",
				indexing: "inherit",
			}),
		},
		{
			name: "meeting-types.saveRules",
			run: form(meetingTypes.saveRules, { id: typeId, rules: [] }),
		},
		{
			name: "meeting-types.saveAccessLists",
			run: form(meetingTypes.saveAccessLists, {
				id: typeId,
				access: {
					public: ["member"],
					internal: ["readers"],
					editorial: ["editors"],
					manage: [],
				},
			}),
		},
		{
			name: "meeting-types.remove",
			run: form(meetingTypes.remove, { id: spareTypeId }),
		},
		{
			name: "protocols.create",
			run: form(protocols.create, { typeId, date: "2026-12-26" }),
		},
		{ name: "protocols.start", run: form(protocols.start, { protocolId }) },
		{ name: "protocols.compile", run: form(protocols.compile, { protocolId }) },
		{ name: "protocols.reopen", run: form(protocols.reopen, { protocolId }) },
		{ name: "protocols.publish", run: form(protocols.publish, { protocolId }) },
		{
			name: "protocols.unpublish",
			run: form(protocols.unpublish, { protocolId }),
		},
		{
			name: "protocols.remove",
			run: form(protocols.remove, {
				protocolId: seeded.spareProtocolId,
				confirmed: "yes",
			}),
		},
		{
			name: "seo.setIndexing",
			run: form(seo.setIndexing, { protocolId, indexing: "inherit" }),
		},
		{
			name: "seo.saveSeo",
			run: form(seo.saveSeo, {
				siteName: "Tingbok",
				descriptionEn: "",
				descriptionDe: "",
				imageAltEn: "",
				imageAltDe: "",
			}),
		},
		{
			name: "seo.removeImage",
			run: form(seo.removeImage, { part: "favicon" }),
		},
		{
			name: "webhooks.webhookEndpoints",
			run: query(webhooks.webhookEndpoints),
		},
		{
			name: "webhooks.webhookEventChoices",
			run: query(webhooks.webhookEventChoices),
		},
		{
			name: "webhooks.webhookDeliveries",
			run: query(webhooks.webhookDeliveries, { endpointId }),
		},
		{
			name: "webhooks.createWebhook",
			run: form(webhooks.createWebhook, {
				url: "https://hooks.example.org/created",
				events: ["protocol.created"],
				enabled: false,
			}),
		},
		{
			name: "webhooks.updateWebhook",
			run: form(webhooks.updateWebhook, {
				endpointId,
				url: "https://hooks.example.org/matrix",
				events: ["protocol.created"],
				enabled: false,
			}),
		},
		{
			name: "webhooks.rotateWebhookSecret",
			run: form(webhooks.rotateWebhookSecret, { endpointId }),
		},
		{
			name: "webhooks.deleteWebhook",
			run: form(webhooks.deleteWebhook, { endpointId: deleteEndpointId }),
		},
		{
			name: "webhooks.redeliverWebhook",
			run: form(webhooks.redeliverWebhook, {
				endpointId,
				deliveryId: randomId(),
			}),
		},
	];
}

/** The exports of a remote file, read from its source. */
function exportsOf(file: string): string[] {
	const source = readFileSync(
		new URL(`../../src/lib/remote/${file}.remote.ts`, import.meta.url),
		"utf8",
	);
	return [...source.matchAll(/^export const (\w+) =/gm)].map(
		(match) => match[1] ?? "",
	);
}

describe("the remote functions of the confidentiality matrix", () => {
	it("calls every export of the six remote files", () => {
		const names = new Set(callsFor().map((call) => call.name));
		const exported = [
			"attachments",
			"history",
			"meeting-types",
			"protocols",
			"seo",
			"webhooks",
		].flatMap((file) => exportsOf(file).map((name) => `${file}.${name}`));
		const missing = exported.filter((name) => !names.has(name));
		expect(missing, "add these to callsFor()").toEqual([]);
	});

	for (const level of LEVEL_NAMES) {
		it(`gives a ${level} reader no internal marker from any remote function`, async () => {
			const leaks: string[] = [];
			const invalid: string[] = [];
			for (const call of callsFor()) {
				const reply = await replyOf(() => call.run(LEVELS[level] as never));
				if (MAY_NOT_SEE.includes(level)) {
					for (const marker of ALL_INTERNAL_MARKERS) {
						if (reply.text.includes(marker))
							leaks.push(`${call.name} shows ${marker}`);
					}
				}
				if (reply.code === "invalid-input" || reply.code === "unexpected") {
					invalid.push(call.name);
				}
			}
			expect(leaks, "internal markers in replies to this reader").toEqual([]);
			if (level === "editorial" || level === "admin") {
				expect(
					invalid,
					"calls the validation refuses, or that fail before their handler runs",
				).toEqual([]);
			}
		});
	}
});
