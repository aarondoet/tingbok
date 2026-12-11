import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { callRemote } from "../../../tests/helpers/remote-functions.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { user } from "#lib/server/db/schema/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { protocolLayout, setProtocolLayout } from "./layout.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const testDatabase = await useTestDatabase();
const config = configFor(testDatabase);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

async function addUser(email: string) {
	const [created] = await db()
		.insert(user)
		.values({ name: "Ida", email, locale: "en" })
		.returning({ id: user.id });
	const id = created!.id;
	return {
		id,
		name: "Ida",
		email,
		locale: "en",
		groups: new Set<string>(),
	};
}

describe("the protocol layout remote functions", () => {
	it("gives anonymous visitors the default layout", async () => {
		expect(await callRemote(protocolLayout)).toBe("source-preview");
	});

	it("stores a signed-in user's layout and reads it back", async () => {
		const person = await addUser("layout-store@example.org");
		const locals = { user: person };
		await callRemote(
			setProtocolLayout,
			{ layout: "all" },
			{ locals, database: db() },
		);
		expect(await callRemote(protocolLayout, undefined, { locals })).toBe("all");
		const other = await addUser("layout-other@example.org");
		expect(
			await callRemote(protocolLayout, undefined, {
				locals: { user: other },
			}),
		).toBe("source-preview");
	});

	it("refuses to store a layout for an anonymous visitor", async () => {
		await expect(
			callRemote(
				setProtocolLayout,
				{ layout: "visual" },
				{ database: db() },
			),
		).rejects.toMatchObject({ status: 401 });
	});

	it("refuses a layout that is not one of the five", async () => {
		await expect(
			callRemote(
				setProtocolLayout,
				{ layout: "preview" },
				{ locals: { user: await addUser("layout-bad@example.org") }, database: db() },
			),
		).rejects.toThrow();
	});
});
