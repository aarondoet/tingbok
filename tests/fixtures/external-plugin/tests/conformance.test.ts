import {
	conformanceChecks,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { it, vi } from "vitest";

// The plugin's own messages come from `i18n.gen.js`, which the host compiles; here they are references.
vi.mock("../i18n.gen.js", () => {
	const texts: Record<string, string> = {
		title: "Sample",
		description: "A sample plugin built outside the repository.",
		permission_greet: "Greet",
		greet_button: "Say hello",
	};
	return {
		m: Object.fromEntries(
			Object.entries(texts).map(([key, text]) => [
				key,
				Object.assign(() => text, { key, parts: () => [text] }),
			]),
		),
	};
});

const plugin: TestPlugin = {
	manifest: (await import("../manifest.js")).default,
	server: (await import("../server.js")).default,
};

for (const check of conformanceChecks({
	plugins: [plugin],
	id: "external:sample",
	database: () => databaseFromEnv(process.env),
})) {
	it(check.name, check.run);
}
