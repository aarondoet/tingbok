import {
	conformanceChecks,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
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
	manifest: (await import("../meetings/manifest.ts")).default,
	server: (await import("../meetings/server.ts")).default as never,
	migrations: fileURLToPath(new URL("../meetings/drizzle", import.meta.url)),
};

for (const check of conformanceChecks({
	plugins: [plugin, dep0, dep1],
	id: "builtin:mail",
	database: () => databaseFromEnv(database.env),
})) {
	it(check.name, check.run);
}
