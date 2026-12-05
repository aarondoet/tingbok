import { isHttpError } from "@sveltejs/kit";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { appendAudit } from "#lib/server/audit/log.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { verifyAudit } from "./audit.remote.ts";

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

const signedIn = (groups: string[]) => ({
	user: {
		id: "u-1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set(groups),
	},
	session: { id: "s-1" },
});

async function typedError(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		if (isHttpError(error)) return error.body;
		throw error;
	}
	throw new Error("expected a typed error");
}

describe("the audit log's verification", () => {
	it("verifies the whole chain for an admin", async () => {
		await appendAudit(db(), {
			action: "core:test.first",
			actor: { kind: "system" },
		});
		await appendAudit(db(), {
			action: "core:test.second",
			actor: { kind: "system" },
		});
		const outcome = await submitForm<{ ok: boolean; checked: number }>(
			verifyAudit,
			{},
			{ locals: signedIn([config.auth.groups.adminGroup]) as never },
		);
		expect(outcome).toEqual({ result: { ok: true, checked: 2 } });
	});

	it("refuses anonymous visitors and members who are not admins", async () => {
		await expect(
			typedError(submitForm(verifyAudit, {}, { locals: {} as never })),
		).resolves.toMatchObject({ code: "unauthenticated" });
		await expect(
			typedError(
				submitForm(
					verifyAudit,
					{},
					{
						locals: signedIn(["member"]) as never,
					},
				),
			),
		).resolves.toMatchObject({ code: "forbidden" });
	});
});
