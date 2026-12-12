/*
 * The search-engine remote functions: a protocol's "Search engines" choice (core:protocol.indexing).
 */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType, protocol } from "../server/db/schema/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import { replaceAccessLists } from "../server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { startStorage, stopStorage } from "../server/storage/index.ts";
import { setIndexing } from "./seo.remote.ts";

const race = vi.hoisted(() => ({ vanished: false }));
vi.mock("#lib/server/seo/protocol-setting.ts", async (original) => {
	const actual =
		await original<typeof import("#lib/server/seo/protocol-setting.ts")>();
	return {
		...actual,
		setProtocolIndexing: (
			...args: Parameters<typeof actual.setProtocolIndexing>
		) =>
			race.vanished
				? Promise.resolve("missing" as const)
				: actual.setProtocolIndexing(...args),
	};
});
vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ seoNoindex: undefined }),
}));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = { info() {}, warn() {}, error() {}, fatal() {} };

const person = (n: number, name: string, groups: string[]) => ({
	user: {
		id: `00000000-0000-4000-8000-00000000000${n}`,
		name,
		email: `${name.toLowerCase()}@example.org`,
		locale: "en",
		groups: new Set(groups),
	},
	session: { id: `00000000-0000-4000-8000-0000000000${n}f` },
	i18n: { locale: "en" },
});
const editor = person(1, "Edith", ["editors"]);
const reader = person(2, "Ruth", ["readers"]);

let protocolId: string;
let slug: string;

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Board", shortName: "BM" })
		.returning({ id: meetingType.id });
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			type!.id,
			{ public: [], internal: ["readers"], editorial: ["editors"], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	slug = "bm-2027-03-01";
	const [row] = await db()
		.insert(protocol)
		.values({
			slug,
			typeId: type!.id,
			status: "published",
			draftedAt: Temporal.Now.instant(),
			publishedAt: Temporal.Now.instant(),
			publishedMarkdown: "x",
			publishedMarkdownPublic: "x",
		})
		.returning({ id: protocol.id });
	protocolId = row!.id;
});
afterAll(async () => {
	stopPermissions();
	await stopJobs();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

async function outcome(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		if (isHttpError(thrown))
			return { status: thrown.status, code: thrown.body.code };
		throw thrown;
	}
	throw new Error("no outcome");
}

describe("setting a protocol's search-engine choice", () => {
	it("is refused for a reader and for an anonymous visitor", async () => {
		const form = { protocolId, indexing: "noindex" };
		expect(
			await outcome(submitForm(setIndexing, form, { locals: reader as never })),
		).toEqual({
			status: 403,
			code: "forbidden",
		});
		expect(await outcome(submitForm(setIndexing, form, {}))).toEqual({
			status: 401,
			code: "unauthenticated",
		});
	});

	it("stores the choice after publishing, audits it and fires the event, once per change", async () => {
		const form = { protocolId, indexing: "noindex" };
		expect(
			await outcome(submitForm(setIndexing, form, { locals: editor as never })),
		).toEqual({
			redirect: `/protocols/${slug}?indexing=1#search-engines`,
		});
		const row = await db().query.protocol.findFirst({
			where: { id: protocolId },
		});
		expect(row!.indexing).toBe("noindex");
		const audit = await db().query.auditLog.findMany({
			where: { action: "core:protocol.indexing-changed" },
		});
		expect(audit).toHaveLength(1);
		expect(audit[0]!.metadata).toMatchObject({
			before: "inherit",
			after: "noindex",
			effective: "noindex",
			source: "protocol",
		});
		// The same choice again changes nothing and writes no second entry.
		await outcome(submitForm(setIndexing, form, { locals: editor as never }));
		expect(
			await db().query.auditLog.findMany({
				where: { action: "core:protocol.indexing-changed" },
			}),
		).toHaveLength(1);
	});

	it("refuses an unknown choice as invalid input and an unknown protocol as not found", async () => {
		const bad = await submitForm(
			setIndexing,
			{ protocolId, indexing: "maybe" },
			{ locals: editor as never },
		);
		expect(bad.issues).toBeDefined();
		expect(
			await outcome(
				submitForm(
					setIndexing,
					{
						protocolId: "00000000-0000-4000-8000-000000000999",
						indexing: "index",
					},
					{ locals: editor as never },
				),
			),
		).toEqual({ status: 404, code: "protocol-not-found" });
	});
});

describe("a protocol that vanishes while the choice is saved", () => {
	it("is reported as not found", async () => {
		race.vanished = true;
		try {
			expect(
				await outcome(
					submitForm(
						setIndexing,
						{ protocolId, indexing: "index" },
						{ locals: editor as never },
					),
				),
			).toEqual({ status: 404, code: "protocol-not-found" });
		} finally {
			race.vanished = false;
		}
	});
});
