import {
	conformanceChecks,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const database = await useTestDatabase();
const plugin: TestPlugin = {
	manifest: (await import("./manifest.ts")).default,
	server: (await import("./server.ts")).default as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

const dep0: TestPlugin = {
	manifest: (await import("../people/manifest.ts")).default,
	server: (await import("../people/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../people/drizzle", import.meta.url)),
};
const dep1: TestPlugin = {
	manifest: (await import("../attendance/manifest.ts")).default,
	server: (await import("../attendance/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../attendance/drizzle", import.meta.url)),
};
const dep2: TestPlugin = {
	manifest: (await import("../printer/manifest.ts")).default,
	server: (await import("../printer/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../printer/drizzle", import.meta.url)),
};

// The search index is optional too: its range is checked against the version it really has.
const search: TestPlugin = {
	manifest: (await import("../search/manifest.ts")).default,
	server: (await import("../search/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../search/drizzle", import.meta.url)),
};

for (const check of conformanceChecks({
	plugins: [plugin, search, dep0, dep1, dep2],
	id: "builtin:motions",
	database: () => databaseFromEnv(database.env),
})) {
	it(check.name, check.run);
}
