import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import client from "./client.ts";
import SearchField from "./SearchField.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

describe("the navigation search field", () => {
	it("is a GET form to the signed-in search page, which works without JavaScript", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:search",
			entry: client,
			target: SearchField,
			props: {},
			answers: {},
		});
		const form = screen.getByRole("search").element() as HTMLFormElement;
		expect(form.method).toBe("get");
		expect(form.getAttribute("action")).toBe("/x/builtin/search");
		expect(form.querySelector('input[name="q"]')).not.toBeNull();
		await expectNoAxeViolations(form);
	});

	it("takes its action and its label from the page that embeds it", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:search",
			entry: client,
			target: SearchField,
			props: { action: "/p/x/builtin/search", label: "Find a motion" },
			answers: {},
		});
		const form = screen.getByRole("search").element() as HTMLFormElement;
		expect(form.getAttribute("action")).toBe("/p/x/builtin/search");
		expect(form.querySelector("label")?.textContent).toBe("Find a motion");
	});
});
