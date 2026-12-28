import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { plugins as bundled } from "../../../../plugins.config.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { coreDatasets } from "../../../lib/server/export/core-datasets.ts";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { EXEMPT } from "./decisions.ts";

/*
 * Every dataset of core and of the built-in plugins can be purged, or is exempt for a reason that
 * `decisions.ts` names. A new dataset fails here until someone decides about it.
 */
useLocale("en");
const ID = "builtin:retention" as PluginId;
const database = await useTestDatabase();
const load = async (folder: string): Promise<TestPlugin> => {
	const of = (file: string) => pathToFileURL(join(process.cwd(), folder, file));
	const migrations = join(process.cwd(), folder, "drizzle");
	return {
		manifest: (await import(/* @vite-ignore */ of("manifest.ts").href)).default,
		server: (await import(/* @vite-ignore */ of("server.ts").href)).default,
		...(existsSync(migrations) ? { migrations } : {}),
	};
};
const never = async () => false;
const host = await createTestHost({
	plugins: await Promise.all(bundled.map(load)),
	database: databaseFromEnv(database.env),
	types: [],
	protocols: [],
	users: [],
	coreDatasets: coreDatasets({
		manifests: () => [],
		timeZone: async () => "UTC",
		purgeProtocol: never,
		purgeUser: never,
		clock: () => Temporal.Now.instant(),
	}).map(({ definition }) => definition),
});
afterAll(() => host.close());

type View = { key: string; effect?: string; exempt?: string };
async function listed(): Promise<View[]> {
	const { def } = host.action(ID, "overview")!;
	const answer = await def.handler(
		{} as never,
		{ db: host.db(ID), actor: { kind: "system" } } as never,
	);
	return (answer as { datasets: View[] }).datasets;
}

describe("the datasets of core and the built-in plugins", () => {
	it("are all there", async () => {
		const datasets = await listed();
		expect([...host.failures]).toEqual([]);
		const sources = new Set(datasets.map(({ key }) => key.split("/")[0]));
		for (const source of ["core", "builtin:people", "builtin:motions"]) {
			expect(sources).toContain(source);
		}
	});

	it("can be purged, or are exempt for a reason", async () => {
		const datasets = await listed();
		expect(
			datasets.filter(
				({ key, effect }) => effect === undefined && !(key in EXEMPT),
			),
		).toEqual([]);
	});

	it("are not exempt when they can be purged or do not exist", async () => {
		const datasets = await listed();
		const without = datasets
			.filter(({ effect }) => effect === undefined)
			.map(({ key }) => key);
		expect(Object.keys(EXEMPT).filter((key) => !without.includes(key))).toEqual(
			[],
		);
	});
});
