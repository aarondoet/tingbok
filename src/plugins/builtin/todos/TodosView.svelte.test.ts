import { describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import client from "./client.ts";
import type { TodosViewData } from "./server.ts";
import { todoDto } from "./testing.ts";
import TodosView from "./TodosView.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

useLocale("en");

const mount = (data: TodosViewData) =>
	mountPluginComponent({
		pluginId: "builtin:todos",
		entry: client,
		target: TodosView,
		props: {
			lang: "todos",
			protocolId: "p-1",
			version: "public",
			attributes: {},
			body: "",
			data,
		},
		answers: {},
	});

describe("a list of todos where a protocol is read", () => {
	it("shows what the server found and asks it nothing more", async () => {
		await forEachPointer(async () => {
			const { screen, call } = await mount({
				invalid: false,
				linked: true,
				todos: [todoDto(), todoDto({ id: "T-2", body: "Buy nails" })],
			});
			expect(screen.container.textContent).toContain("Paint the shed");
			expect(screen.container.textContent).toContain("Buy nails");
			expect(
				[...screen.container.querySelectorAll("a")].map((link) =>
					link.getAttribute("href"),
				),
			).toContain("/x/builtin/todos/T-1");
			expect(call).not.toHaveBeenCalled();
			await expectNoAxeViolationsInBothThemes(screen.container);
			await screen.unmount();
		});
	});

	it("links no page for a reader who may not open it", async () => {
		const { screen } = await mount({
			invalid: false,
			linked: false,
			todos: [todoDto()],
		});
		expect(screen.container.textContent).toContain("Paint the shed");
		expect(screen.container.querySelector("a")).toBeNull();
	});

	it("says when nothing matches", async () => {
		const { screen } = await mount({ invalid: false, linked: true, todos: [] });
		expect(screen.container.querySelector("li")).toBeNull();
		expect(screen.container.querySelectorAll("p").length).toBeGreaterThan(1);
	});

	it("says when the filter cannot be read", async () => {
		const { screen } = await mount({ invalid: true, linked: true, todos: [] });
		expect(screen.container.querySelector("ul")).toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
