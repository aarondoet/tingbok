import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import client from "./client.ts";
import PublicSearchField from "./PublicSearchField.svelte";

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

const mount = (
	answers: Parameters<typeof mountPluginComponent>[0]["answers"],
) =>
	mountPluginComponent({
		pluginId: "builtin:search",
		entry: client,
		target: PublicSearchField,
		props: {},
		answers,
	});

describe("the public header's search field", () => {
	it("is offered when anonymous search is available and submits to the public page", async () => {
		const { screen } = await mount({
			availability: () => ({ anonymous: true }),
		});
		await settle();
		const form = screen.getByRole("search").element() as HTMLFormElement;
		expect(form.method).toBe("get");
		expect(form.getAttribute("action")).toBe("/p/x/builtin/search");
		await expectNoAxeViolations(form);
	});

	it("is not offered when no type allows anonymous reading", async () => {
		await mount({ availability: () => ({ anonymous: false }) });
		await settle();
		expect(document.querySelector('form[role="search"]')).toBeNull();
	});

	it("is not offered when the availability cannot be read", async () => {
		await mount({
			availability: () => {
				throw new Error("down");
			},
		});
		await settle();
		expect(document.querySelector('form[role="search"]')).toBeNull();
	});
});
