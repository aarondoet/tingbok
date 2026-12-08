import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import {
	conformanceChecks,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { render } from "svelte/server";
import { beforeAll, expect, it, vi } from "vitest";

// The host compiles the plugin's messages. Here `m` is built from the English catalogue.
vi.mock("../i18n.gen.js", async () => {
	const { default: texts } = await import("../messages/en.json");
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

// The checks every plugin passes, against a real database.
for (const check of conformanceChecks({
	plugins: [plugin],
	id: "example:plugin",
	database: () => databaseFromEnv(process.env),
})) {
	it(check.name, check.run);
}

// The host sets the locale in its layout; a test sets it itself.
beforeAll(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});

it("renders the page", async () => {
	const { default: Hello } = await import("../Hello.svelte");
	expect(render(Hello).body).toContain("greets people");
});
