import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { PAGE_SIZE } from "#lib/server/audit/query.ts";
import { appendAudit } from "#lib/server/audit/log.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { GET as exportLog } from "./export/+server.ts";
import { load } from "./+page.server.ts";

vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

const admin = {
	user: {
		id: "u-1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set([config.auth.groups.adminGroup]),
	},
	session: { id: "s-1" },
};
const member = {
	user: {
		id: "u-2",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "s-2" },
};

// Enough entries for a second page, and one entry the filter finds.
for (let index = 0; index < PAGE_SIZE; index++) {
	await appendAudit(db(), {
		action: "core:bulk.event",
		actor: { kind: "system" },
	});
}
const login = await appendAudit(db(), {
	action: "core:auth.login",
	actor: { kind: "token", id: "tok-1" },
	target: { kind: "session", id: "sess-9" },
});

/** Runs `fn` and returns the HTTP error it throws. */
async function httpErrorOf(
	fn: () => unknown,
): Promise<{ status: number; body: unknown }> {
	try {
		await fn();
	} catch (error) {
		if (isHttpError(error)) return { status: error.status, body: error.body };
		throw error;
	}
	throw new Error("expected an HTTP error");
}

const url = (query = "") => new URL(`http://localhost/admin/audit${query}`);

describe("the audit viewer's data", () => {
	it("sends anonymous visitors to sign in and back here", async () => {
		let thrown: unknown;
		try {
			await load({ locals: {}, url: url("?actor=token") } as never);
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location: "/login?redirect=%2Fadmin%2Faudit%3Factor%3Dtoken",
		});
	});

	it("refuses members who are not admins", async () => {
		await expect(
			httpErrorOf(() => load({ locals: member, url: url() } as never)),
		).resolves.toMatchObject({ status: 403 });
	});

	it("gives an admin the page of entries, the older link and the filter values", async () => {
		const data = (await load({
			locals: admin,
			url: url(),
		} as never)) as Exclude<Awaited<ReturnType<typeof load>>, void>;
		if (!("entries" in data)) throw new Error("no data");
		expect(data.entries).toHaveLength(PAGE_SIZE);
		expect(data.values).toEqual({
			actor: "",
			action: "",
			target: "",
			from: "",
			to: "",
		});
		expect(data.links.older).toMatch(/^\/admin\/audit\?before=\d+$/);
		expect(data.links.clear).toBe("/admin/audit");
		expect(data.links.export).toBe("/admin/audit/export");
		expect(data.selected).toBeUndefined();
	});

	it("keeps the filter in the links and opens the entry it names", async () => {
		const data = (await load({
			locals: admin,
			url: url(`?actor=token&before=999999&entry=${login.id}`),
		} as never)) as Exclude<Awaited<ReturnType<typeof load>>, void>;
		if (!("entries" in data)) throw new Error("no data");
		expect(
			data.entries.map((entry: { action: string }) => entry.action),
		).toEqual(["core:auth.login"]);
		expect(data.values.actor).toBe("token");
		expect(data.selected?.seq).toBe(login.seq);
		expect(data.links.close).toBe("/admin/audit?actor=token&before=999999");
		expect(data.links.export).toBe("/admin/audit/export?actor=token");
		expect(data.entries[0]!.href).toBe(
			`/admin/audit?actor=token&before=999999&entry=${login.id}`,
		);
	});

	it("answers 400 for a filter it cannot use", async () => {
		await expect(
			httpErrorOf(() =>
				load({ locals: admin, url: url("?actor=robot") } as never),
			),
		).resolves.toMatchObject({ status: 400 });
	});
});

describe("the audit log's CSV download", () => {
	it("sends the filtered entries as an attachment", async () => {
		const response = await exportLog({
			locals: admin,
			url: url("?actor=token"),
		} as never);
		expect(response.headers.get("content-type")).toBe(
			"text/csv; charset=utf-8",
		);
		expect(response.headers.get("content-disposition")).toMatch(
			/^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/,
		);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const text = await response.text();
		expect(text.split("\r\n").filter(Boolean)).toHaveLength(2);
	});

	it("refuses anonymous visitors and members", async () => {
		let thrown: unknown;
		try {
			await exportLog({ locals: {}, url: url() } as never);
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		await expect(
			httpErrorOf(() => exportLog({ locals: member, url: url() } as never)),
		).resolves.toMatchObject({ status: 403 });
	});
});
