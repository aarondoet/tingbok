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
import { startStorage, stopStorage } from "#lib/server/storage/index.ts";
import {
	exportContents,
	instanceExports,
	requestInstanceExport,
} from "./export.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
const { state, enqueue } = vi.hoisted(() => ({
	state: { config: undefined as unknown },
	enqueue: vi.fn(async () => "job"),
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("#lib/server/jobs/index.ts", () => ({ jobs: () => ({ enqueue }) }));
useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
state.config = config;
const silent = { info() {}, warn() {}, error() {}, fatal() {} } as never;
await startDatabase(config, { log: silent });
await startStorage(config, { log: silent });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopDatabase();
});

// raw-sql: an administrator, as better-auth writes the user row.
const [ada] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES ('Ada', 'ada.export@example.org', 'en') RETURNING id`;
const call = (groups: string[]) => ({
	locals: {
		user: {
			id: ada!.id,
			name: "Ada",
			email: "ada.export@example.org",
			locale: "en",
			groups: new Set(groups),
		},
		session: { id: "s" },
	} as never,
	database: db(),
});

describe("the data export's remote functions", () => {
	it("refuse members", async () => {
		const member = call(["member"]);
		await expect(
			callRemote(exportContents, undefined, member),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			callRemote(instanceExports, undefined, member),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			submitForm(requestInstanceExport, {}, member),
		).rejects.toMatchObject({ status: 403 });
	});

	it("name the kinds of data, and request one export at a time", async () => {
		const admin = call(["admin"]);
		const contents = await callRemote<{ key: string; label: string }[]>(
			exportContents,
			undefined,
			admin,
		);
		expect(contents).toContainEqual({
			key: "core/protocols",
			label: "Protocols",
		});
		expect(await submitForm(requestInstanceExport, {}, admin)).toMatchObject({
			result: { requested: true },
		});
		expect(await submitForm(requestInstanceExport, {}, admin)).toMatchObject({
			result: { requested: false },
		});
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(await callRemote(instanceExports, undefined, admin)).toMatchObject([
			{ state: "queued", requestedBy: "Ada" },
		]);
	});
});
