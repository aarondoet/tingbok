/* The settings of a meeting type: the actions behind the plugin's section of the type form. */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const TODOS = "builtin:todos" as PluginId;

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		types: [{ id: "board", name: "Board" }],
		settings: {
			[TODOS]: { reminders: { offsetsDays: [3], overdueRepeatDays: null } },
		},
	});
	expect([...host.failures]).toEqual([]);
});
afterAll(() => host?.close());

const run = (name: string, input: Record<string, unknown> = {}) =>
	host
		.db(TODOS)
		.transaction(async (tx) =>
			host
				.action(TODOS, name)!
				.def.handler(
					{ typeId: "board", ...input } as never,
					{ db: tx, actor: { kind: "user", id: "manager" } } as never,
				),
		);

it("is for those who manage the type", () => {
	for (const name of ["typeSettings", "saveTypeSettings"]) {
		expect(host.action(TODOS, name)!.def).toMatchObject({
			permission: "core:meeting-type.manage",
			meetingType: "typeId",
		});
	}
});

describe("the section of the meeting type form", () => {
	const instance = {
		enabled: true,
		offsetsDays: [3],
		afterCreatedDays: [7],
		overdueRepeatDays: null,
	};

	it("shows the instance's reminders, stores the type's own and goes back", async () => {
		await expect(run("typeSettings")).resolves.toEqual({ own: {}, instance });
		const own = {
			enabled: false,
			offsetsDays: [7, 0],
			afterCreatedDays: [],
			overdueRepeatDays: 2,
		};
		await run("saveTypeSettings", { own });
		await expect(run("typeSettings")).resolves.toEqual({ own, instance });
		await expect(run("saveTypeSettings", { own: {} })).resolves.toEqual({
			saved: true,
		});
		await expect(run("typeSettings")).resolves.toEqual({ own: {}, instance });
	});

	it("tells no repeat of its own from the instance's", async () => {
		await run("saveTypeSettings", { own: { overdueRepeatDays: null } });
		await expect(run("typeSettings")).resolves.toEqual({
			own: { overdueRepeatDays: null },
			instance,
		});
	});
});
