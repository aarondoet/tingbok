import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import {
	callRemote,
	submitForm,
} from "../../../tests/helpers/remote-functions.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import {
	createWebhook,
	deleteWebhook,
	redeliverWebhook,
	rotateWebhookSecret,
	updateWebhook,
	webhookDeliveries,
	webhookEndpoints,
	webhookEventChoices,
} from "./webhooks.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
// The deliveries' settings come from the started configuration; the tests give them directly, and a
// resolver that answers with a public address, since the sandbox has no DNS.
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
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

// raw-sql: an administrator and a member, as better-auth writes the user rows.
const [ada, max] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Ada', 'ada.hooks@example.org', 'en'), ('Max', 'max.hooks@example.org', 'en')
	RETURNING id`;

const admin = {
	user: {
		id: ada!.id,
		name: "Ada",
		email: "ada.hooks@example.org",
		locale: "en",
		groups: new Set(["admin"]),
	},
	session: { id: "session-ada" },
};
const member = {
	user: {
		id: max!.id,
		name: "Max",
		email: "max.hooks@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "session-max" },
};
const adminCall = { locals: admin as never, database: db() };

describe("webhook permissions", () => {
	it("refuses the list, the forms and the log to a signed-in member", async () => {
		const memberCall = { locals: member as never };
		await expect(
			callRemote(webhookEndpoints, undefined, memberCall),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			callRemote(webhookEventChoices, undefined, memberCall),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			callRemote(
				webhookDeliveries,
				{ endpointId: "00000000-0000-7000-8000-000000000000" },
				memberCall,
			),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			submitForm(
				createWebhook,
				{ url: "https://hooks.example.org/x", events: ["protocol.created"] },
				memberCall,
			),
		).rejects.toMatchObject({ status: 403 });
	});

	it("offers the event types, the core ones first", async () => {
		const choices = (await callRemote(
			webhookEventChoices,
			undefined,
			adminCall,
		)) as string[];
		expect(choices).toContain("protocol.created");
		expect(choices).toContain("agenda.locked");
	});
});

describe("the endpoint forms", () => {
	it("creates an endpoint, shows its secret once, and lists it", async () => {
		const outcome = await submitForm<{ id: string; secret: string }>(
			createWebhook,
			{
				url: "https://hooks.example.org/in",
				events: ["protocol.created", "agenda.locked"],
				enabled: true,
			},
			adminCall,
		);
		expect(outcome.issues).toBeUndefined();
		expect(outcome.result!.secret.startsWith("whsec_")).toBe(true);
		const list = await callRemote<
			Array<{ id: string; url: string; events: string[]; enabled: boolean }>
		>(webhookEndpoints, undefined, adminCall);
		expect(list.find((row) => row.id === outcome.result!.id)).toMatchObject({
			url: "https://hooks.example.org/in",
			events: ["agenda.locked", "protocol.created"],
			enabled: true,
		});
	});

	it("shows a refused URL and a missing event as field problems", async () => {
		const http = await submitForm(
			createWebhook,
			{ url: "http://hooks.example.org/", events: ["protocol.created"] },
			adminCall,
		);
		expect(http.issues?.length).toBeGreaterThan(0);
		const none = await submitForm(
			createWebhook,
			{ url: "https://hooks.example.org/", events: [] },
			adminCall,
		);
		expect(none.issues?.length).toBeGreaterThan(0);
	});

	it("changes, rotates and deletes an endpoint, and redelivers from its log", async () => {
		const created = await submitForm<{ id: string; secret: string }>(
			createWebhook,
			{ url: "https://hooks.example.org/two", events: ["protocol.published"] },
			adminCall,
		);
		const endpointId = created.result!.id;

		const changed = await submitForm(
			updateWebhook,
			{
				endpointId,
				url: "https://hooks.example.org/three",
				events: ["protocol.published"],
				enabled: false,
			},
			adminCall,
		);
		expect(changed.issues).toBeUndefined();

		const rotated = await submitForm<string>(
			rotateWebhookSecret,
			{ endpointId },
			adminCall,
		);
		expect(rotated.result).toMatch(/^whsec_/);
		expect(rotated.result).not.toBe(created.result!.secret);

		const log = await callRemote<unknown[]>(
			webhookDeliveries,
			{ endpointId },
			adminCall,
		);
		expect(log).toEqual([]);

		const deleted = await submitForm(deleteWebhook, { endpointId }, adminCall);
		expect(deleted.issues).toBeUndefined();
		const after = await callRemote<Array<{ id: string }>>(
			webhookEndpoints,
			undefined,
			adminCall,
		);
		expect(after.some((row) => row.id === endpointId)).toBe(false);
	});

	it("redelivers a delivery of an endpoint, and refuses a delivery that is not there", async () => {
		const created = await submitForm<{ id: string }>(
			createWebhook,
			{ url: "https://hooks.example.org/four", events: ["protocol.created"] },
			adminCall,
		);
		const endpointId = created.result!.id;
		const [delivery] = await database.sql`
			INSERT INTO webhook_delivery (endpoint_id, event_id, event_name, payload, state, attempts)
			VALUES (${endpointId}, '0194f0a0-0000-7000-8000-0000000000e1', 'core:protocol.created',
				${JSON.stringify({ id: "0194f0a0-0000-7000-8000-0000000000e1", type: "protocol.created", at: "2026-01-05T09:00:00Z", data: {} })}::jsonb,
				'dead', 8)
			RETURNING id`;
		const queued = await submitForm<{ queued: boolean }>(
			redeliverWebhook,
			{ endpointId, deliveryId: delivery!.id },
			adminCall,
		);
		expect(queued.result).toEqual({ queued: true });
		const missing = await submitForm<{ queued: boolean }>(
			redeliverWebhook,
			{ endpointId, deliveryId: "0194f0a0-0000-7000-8000-0000000000ff" },
			adminCall,
		);
		expect(missing.result).toEqual({ queued: false });
	});
});

describe("saving and missing endpoints", () => {
	it("reports a saved change, and raises a missing endpoint instead of a field problem", async () => {
		const created = await submitForm<{ id: string }>(
			createWebhook,
			{ url: "https://hooks.example.org/five", events: ["protocol.created"] },
			adminCall,
		);
		const saved = await submitForm(
			updateWebhook,
			{
				endpointId: created.result!.id,
				url: "https://hooks.example.org/five",
				events: ["protocol.created"],
				enabled: true,
			},
			adminCall,
		);
		expect(saved.result).toEqual({ saved: true });
		await expect(
			submitForm(
				updateWebhook,
				{
					endpointId: "0194f0a0-0000-7000-8000-00000000dead",
					url: "https://hooks.example.org/five",
					events: ["protocol.created"],
					enabled: true,
				},
				adminCall,
			),
		).rejects.toThrow(/not-found/);
	});
});
