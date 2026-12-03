import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { verifyAuditChain } from "../../src/lib/server/audit/chain.ts";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { connect } from "../../src/lib/server/db/client.ts";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";
import { jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const instances = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];
const { db, close } = connect(dbConnectionOptions(configFor(database).db), 1);
afterAll(close);

/** Signs a new user in and out on `instance`, from its own address. */
async function signInAndOut(instance: Instance, n: number): Promise<void> {
	const id = `audit-${randomUUID()}`;
	const address = `198.51.100.${n}`;
	mockUser(mock, id, { name: "Ada Audit", email: `${id}@example.org` });
	const cookies = await signIn(mock, id, instance, instance, address);
	await send(instance, "/auth/sign-out", { cookies, address, form: {} });
}

/** A provider callback that comes back with an error. */
function failedCallback(instance: Instance, n: number) {
	return send(instance, "/api/auth/callback/oidc?error=access_denied&state=x", {
		cookies: jar(),
		address: `203.0.113.${n}`,
	});
}

it("two instances appending at the same time keep one valid chain", async () => {
	const work: Promise<unknown>[] = [];
	for (let n = 1; n <= 6; n++) {
		for (const instance of instances) {
			work.push(signInAndOut(instance, n), failedCallback(instance, n));
		}
	}
	await Promise.all(work);
	const count = async (action: string) =>
		(await db.query.auditLog.findMany({ where: { action } })).length;
	expect(await count("core:auth.login")).toBe(12);
	expect(await count("core:auth.logout")).toBe(12);
	expect(await count("core:auth.login-failed")).toBe(12);
	expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
});
