import { createTestHost, databaseFromEnv } from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { PluginId } from "@tingbok/plugin-sdk";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { mark, policy, run } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_retention_", Object.keys(en)),
);

const database = await useTestDatabase();
const host = await createTestHost({
	plugins: [
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
	],
	database: databaseFromEnv(database.env),
});
afterAll(() => host.close());
const db = host.db("builtin:retention" as PluginId);
const at = Temporal.Instant.from("2026-12-24T10:00:00Z");

/** The constraint a statement breaks. */
const broken = (statement: Promise<unknown>) =>
	statement.then(
		() => undefined,
		(caught: { cause?: { constraint_name?: string; constraint?: string } }) =>
			caught.cause?.constraint_name ?? caught.cause?.constraint,
	);

describe("the tables", () => {
	it("take an age of at least a day, or none", async () => {
		await db.insert(policy).values({ dataset: "a", days: null });
		await db.insert(policy).values({ dataset: "b", days: 1 });
		expect(
			await broken(db.insert(policy).values({ dataset: "c", days: 0 })),
		).toBe("policy_days");
	});

	it("know the states of a mark and of a run", async () => {
		expect(
			await broken(
				db
					.insert(mark)
					.values({ dataset: "a", recordId: "1", state: "new" as never, at }),
			),
		).toBe("mark_state");
		expect(
			await broken(
				db.insert(run).values({
					id: "r",
					state: "new" as never,
					startedAt: at,
					finished: [],
					counts: {},
				}),
			),
		).toBe("run_state");
	});

	it("allow one unfinished run and any number of finished ones", async () => {
		const add = (id: string, state: "running" | "done") =>
			db
				.insert(run)
				.values({ id, state, startedAt: at, finished: [], counts: {} });
		await add("1", "done");
		await add("2", "done");
		await add("3", "running");
		expect(await broken(add("4", "running"))).toBe("run_unfinished");
	});
});
