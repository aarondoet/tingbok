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
	apiKeys,
	apiKeyScopes,
	createApiKey,
	revokeApiKey,
} from "./api-keys.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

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
		('Ada', 'ada@example.org', 'en'), ('Max', 'max@example.org', 'en')
	RETURNING id`;

const admin = {
	user: {
		id: ada!.id,
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set(["admin"]),
	},
	session: { id: "session-ada" },
};
const member = {
	user: {
		id: max!.id,
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "session-max" },
};

const adminCall = { locals: admin as never, database: db() };

describe("API key permissions", () => {
	it("refuses the list, the form and the revocation to a signed-in member", async () => {
		await expect(
			callRemote(apiKeys, undefined, { locals: member as never }),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			submitForm(
				createApiKey,
				{ name: "Nope", scopes: ["core:protocol.read"], expiry: "none" },
				{ locals: member as never },
			),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			submitForm(
				revokeApiKey,
				{ keyId: "00000000-0000-7000-8000-000000000000" },
				{ locals: member as never },
			),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			callRemote(apiKeyScopes, undefined, { locals: member as never }),
		).rejects.toMatchObject({ status: 403 });
	});

	it("offers the admin the permissions a key may hold, sorted, without the reserved ones", async () => {
		const choices = (await callRemote(apiKeyScopes, undefined, adminCall)) as {
			id: string;
			label: string;
		}[];
		const ids = choices.map((choice) => choice.id);
		expect(ids).toContain("core:protocol.read");
		expect(ids).not.toContain("core:token.manage");
		expect(ids).not.toContain("core:token.create");
		expect(ids).toEqual([...ids].sort());
		expect(choices.find((c) => c.id === "core:protocol.read")?.label).toBe(
			"Read protocols (public version)",
		);
	});
});

describe("creating a key", () => {
	it("returns the secret once, and the list then shows the key without it", async () => {
		const outcome = await submitForm<{ id: string; secret: string }>(
			createApiKey,
			{
				name: "Printer bridge",
				scopes: ["core:protocol.read", "core:protocol.edit"],
				expiry: "30",
			},
			adminCall,
		);
		expect(outcome.issues).toBeUndefined();
		expect(outcome.result!.secret.startsWith("tbk_")).toBe(true);
		const list = await callRemote<
			Array<{ id: string; name: string; scopes: string[]; status: string }>
		>(apiKeys, undefined, adminCall);
		const created = list.find((key) => key.id === outcome.result!.id)!;
		expect(created).toMatchObject({
			name: "Printer bridge",
			scopes: ["core:protocol.edit", "core:protocol.read"],
			status: "active",
		});
		expect(JSON.stringify(list)).not.toContain(outcome.result!.secret);
	});

	it("refuses a key without permissions, a permission keys never hold, and a past until date", async () => {
		const none = await submitForm(
			createApiKey,
			{ name: "No scopes", scopes: [], expiry: "none" },
			adminCall,
		);
		expect(none.issues?.[0]?.path).toEqual(["scopes"]);

		const reserved = await submitForm(
			createApiKey,
			{ name: "Key maker", scopes: ["core:token.create"], expiry: "none" },
			adminCall,
		);
		expect(reserved.issues?.[0]?.path).toEqual(["scopes"]);

		const past = await submitForm(
			createApiKey,
			{
				name: "Past",
				scopes: ["core:protocol.read"],
				expiry: "until",
				until: "2001-01-01",
			},
			adminCall,
		);
		expect(past.issues?.[0]?.path).toEqual(["until"]);

		const missing = await submitForm(
			createApiKey,
			{
				name: "Missing",
				scopes: ["core:protocol.read"],
				expiry: "until",
				until: "",
			},
			adminCall,
		);
		expect(missing.issues?.[0]?.path).toEqual(["until"]);
	});

	it("accepts a future until date", async () => {
		const outcome = await submitForm<{ id: string }>(
			createApiKey,
			{
				name: "Until",
				scopes: ["core:protocol.read"],
				expiry: "until",
				until: "2099-06-30",
			},
			adminCall,
		);
		expect(outcome.result).toBeDefined();
	});
});

describe("revoking a key", () => {
	it("revokes once; the second attempt changes nothing", async () => {
		const created = await submitForm<{ id: string }>(
			createApiKey,
			{ name: "Revocable", scopes: ["core:protocol.read"], expiry: "none" },
			adminCall,
		);
		const first = await submitForm<{ revoked: boolean }>(
			revokeApiKey,
			{ keyId: created.result!.id },
			adminCall,
		);
		const second = await submitForm<{ revoked: boolean }>(
			revokeApiKey,
			{ keyId: created.result!.id },
			adminCall,
		);
		expect(first.result).toEqual({ revoked: true });
		expect(second.result).toEqual({ revoked: false });
	});
});
