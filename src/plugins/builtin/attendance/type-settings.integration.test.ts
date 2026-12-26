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
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ATTENDANCE = "builtin:attendance" as PluginId;

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest: (await import("../people/manifest.ts")).default,
				server: (await import("../people/server.ts")).default as never,
				migrations: fileURLToPath(
					new URL("../people/drizzle", import.meta.url),
				),
			},
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		types: [{ id: "board", name: "Board" }],
	});
	expect([...host.failures]).toEqual([]);
});
afterAll(() => host?.close());

const run = (name: string, input: Record<string, unknown> = {}) =>
	host
		.db(ATTENDANCE)
		.transaction(async (tx) =>
			host
				.action(ATTENDANCE, name)!
				.def.handler(
					{ typeId: "board", ...input } as never,
					{ db: tx, actor: { kind: "user", id: "manager" } } as never,
				),
		);

it("is for those who manage the type", () => {
	for (const name of ["typeSettings", "saveTypeSettings"]) {
		expect(host.action(ATTENDANCE, name)!.def).toMatchObject({
			permission: "core:meeting-type.manage",
			meetingType: "typeId",
		});
	}
});

const EMPTY = {
	expectedGroup: "",
	maxProxies: "",
	quorumMin: "",
	quorumNum: "",
	quorumDen: "",
	quorumStrict: false,
	quorumWeighted: false,
};

describe("the section of the meeting type form", () => {
	it("is empty at first, stores what was entered and clears it again", async () => {
		await expect(run("typeSettings")).resolves.toEqual(EMPTY);
		const entered = {
			expectedGroup: "G-1",
			maxProxies: "2",
			quorumMin: "3",
			quorumNum: "1",
			quorumDen: "2",
			quorumStrict: true,
			quorumWeighted: true,
		};
		await expect(run("saveTypeSettings", entered)).resolves.toEqual({});
		await expect(run("typeSettings")).resolves.toEqual(entered);
		await run("saveTypeSettings", EMPTY);
		await expect(run("typeSettings")).resolves.toEqual(EMPTY);
	});

	it("stores nothing when a field is wrong, and names it", async () => {
		await expect(
			run("saveTypeSettings", { ...EMPTY, maxProxies: "5", quorumNum: "1" }),
		).resolves.toEqual({ problem: "quorum-share" });
		await expect(run("typeSettings")).resolves.toEqual(EMPTY);
	});
});
