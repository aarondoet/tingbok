/*
 * The invitations are a read path of the confidentiality suite. An event that invites people reaches them, whoever
 * created it and nobody else: neither its text nor who is invited shows in the lists of others, and a link that is
 * none tells nothing. Nobody sees the address of somebody who was invited by it.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import en from "../../src/plugins/builtin/calendar/messages/english.ts";
import peopleEn from "../../src/plugins/builtin/people/messages/en.json" with { type: "json" };
import { sourceEvent } from "../../src/plugins/builtin/calendar/schema.ts";
import type { CalendarExports } from "../../src/plugins/builtin/calendar/types.ts";
import type { PeopleExports } from "../../src/plugins/builtin/people/types.ts";
import { ALL_INTERNAL_MARKERS } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/calendar/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);
vi.mock("../../src/plugins/builtin/people/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(peopleEn)),
);

const CAL = "builtin:calendar" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const KEY = `${CONSUMER}/meeting:1`;
const ADDRESS = "guest@example.org";
const MARKERS = ALL_INTERNAL_MARKERS.join(" ");
const database = await useTestDatabase();
let host: TestHost;

const plugin = async (name: "calendar" | "people") => ({
	manifest: (await import(`../../src/plugins/builtin/${name}/manifest.ts`))
		.default,
	server: (await import(`../../src/plugins/builtin/${name}/server.ts`)).default,
	migrations: fileURLToPath(
		new URL(`../../src/plugins/builtin/${name}/drizzle`, import.meta.url),
	),
});

beforeAll(async () => {
	host = await createTestHost({
		plugins: [await plugin("people"), await plugin("calendar")],
		database: databaseFromEnv(database.env),
		users: ["invited", "creator", "other"].map((id) => ({
			id,
			name: id,
			email: `${id}@example.org`,
			locale: "en",
		})),
	});
	const people = host.exportsOf(PEOPLE) as PeopleExports;
	const { personId } = await people.createPerson({
		displayName: "Ina",
		kind: "contact",
	});
	await people.linkPerson(personId, "invited");
	const { personId: other } = await people.createPerson({
		displayName: "Otto",
		kind: "contact",
	});
	await people.linkPerson(other, "other");
	const calendar = host.access(CONSUMER).get(CAL) as CalendarExports;
	calendar.registerSourceKind({
		id: "meeting",
		label: "Meeting" as never,
		defaultEnabled: true,
	});
	await calendar.upsertEvent({
		sourceKey: KEY,
		title: `Dinner ${MARKERS}`,
		location: MARKERS,
		description: MARKERS,
		start: Temporal.PlainDateTime.from("2999-01-01T18:00:00"),
		audience: {},
		attendees: [{ personId }, { address: ADDRESS }],
	});
	await host
		.db(CAL)
		.update(sourceEvent)
		.set({ createdBy: "creator" })
		.where(eq(sourceEvent.sourceKey, KEY));
});
afterAll(async () => {
	await host?.close();
});

/** What an action answers this reader, as text. */
const read = async (name: string, input: object, id?: string) =>
	JSON.stringify(
		await host.action(CAL, name)!.def.handler(
			input as never,
			{
				db: host.db(CAL),
				actor: id === undefined ? { kind: "anonymous" } : { kind: "user", id },
			} as never,
		),
	);

describe("confidentiality of the invitations", () => {
	it("lists an event for whom it invites and for whoever created it, without addresses", async () => {
		for (const id of ["invited", "creator"]) {
			const text = await read("invitations", {}, id);
			for (const marker of ALL_INTERNAL_MARKERS) expect(text).toContain(marker);
			expect(text).toContain("Ina");
			expect(text).not.toContain(ADDRESS);
		}
	});

	it("tells everybody else nothing about it", async () => {
		const texts = [
			await read("invitations", {}, "other"),
			await read("invitation", { token: "x" }),
			await read("invitation", {}),
			await read("invitation", { token: "x" }, "other"),
		];
		for (const text of texts) {
			for (const marker of [...ALL_INTERNAL_MARKERS, ADDRESS, "Ina"]) {
				expect(text).not.toContain(marker);
			}
		}
	});
});
