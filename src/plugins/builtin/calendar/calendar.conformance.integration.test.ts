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
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const database = await useTestDatabase();
const plugin: TestPlugin = {
	manifest: (await import("./manifest.ts")).default,
	server: (await import("./server.ts")).default as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

for (const check of conformanceChecks({
	plugins: [plugin],
	id: "builtin:calendar",
	database: () => databaseFromEnv(database.env),
})) {
	it(check.name, check.run);
}
