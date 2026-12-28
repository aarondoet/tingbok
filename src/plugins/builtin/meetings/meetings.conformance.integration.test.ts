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
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const database = await useTestDatabase();
const plugin: TestPlugin = {
	manifest: (await import("./manifest.ts")).default,
	server: (await import("./server.ts")).default as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

const dep0: TestPlugin = {
	manifest: (await import("../calendar/manifest.ts")).default,
	server: (await import("../calendar/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../calendar/drizzle", import.meta.url)),
};

const dep1: TestPlugin = {
	manifest: (await import("../motions/manifest.ts")).default,
	server: (await import("../motions/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../motions/drizzle", import.meta.url)),
};

const dep2: TestPlugin = {
	manifest: (await import("../attendance/manifest.ts")).default,
	server: (await import("../attendance/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../attendance/drizzle", import.meta.url)),
};

for (const check of conformanceChecks({
	plugins: [plugin, dep0, dep1, dep2],
	id: "builtin:meetings",
	database: () => databaseFromEnv(database.env),
})) {
	it(check.name, check.run);
}
