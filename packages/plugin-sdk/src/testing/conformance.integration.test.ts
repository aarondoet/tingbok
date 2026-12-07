import { describe, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import { conformanceChecks } from "./conformance.ts";
import { databaseFromEnv, type TestPlugin } from "./host.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";

vi.mock("../../../../tests/fixtures/plugins/example-hello/i18n.gen.js", () =>
	sampleMessages("plugin_example_hello_", [
		"title",
		"description",
		"permission_greet",
		"setting_greeting",
		"greeting",
		"greet_button",
		"reset_title",
		"reset_button",
	]),
);
vi.mock("../../../../tests/fixtures/plugins/example-lib-v1/i18n.gen.js", () =>
	sampleMessages("plugin_example_lib_", ["title", "description"]),
);
vi.mock("../../../../tests/fixtures/plugins/example-consumer/i18n.gen.js", () =>
	sampleMessages("plugin_example_consumer_", ["title", "description"]),
);

const fixture = (name: string) => `../../../../tests/fixtures/plugins/${name}`;

async function load(name: string): Promise<TestPlugin> {
	const base = fixture(name);
	const manifest = (await import(`${base}/manifest.ts`)).default;
	const server = await import(`${base}/server.ts`).then(
		(module) => module.default,
		() => undefined,
	);
	return { manifest, server };
}

const plugins = await Promise.all([
	load("example-hello"),
	load("example-lib-v1"),
	load("example-consumer"),
]);

// Each sample runs the conformance checks against the other two, on its own scratch database.
for (const id of [
	"example:hello",
	"example:lib",
	"example:consumer",
] as const) {
	describe(`conformance of ${id}`, () => {
		const database = useTestDatabase();
		const checks = conformanceChecks({
			plugins,
			id: id as PluginId,
			database: async () => databaseFromEnv((await database).env),
		});
		for (const check of checks) it(check.name, check.run);
	});
}
