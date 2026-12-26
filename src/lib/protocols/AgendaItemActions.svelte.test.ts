import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../app.css";
import { expectNoAxeViolations } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Nothing from "../../../tests/helpers/plugin-client/Nothing.svelte";
import PropsProbe from "../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../tests/helpers/plugin-client/slots.ts";
import AgendaItemActions from "./AgendaItemActions.svelte";

useLocale("en");

const item = {
	protocolId: "p-1",
	anchor: "budget",
	title: "Budget",
	canEdit: true,
};
const show = (runtime?: ReturnType<typeof runtimeWithSlots>) =>
	render(Provide, {
		props: { runtime, target: AgendaItemActions as never, props: item },
	});

describe("AgendaItemActions", () => {
	it("groups what plugins add under the item's title and hands them the item", async () => {
		const screen = await show(
			runtimeWithSlots({ "agenda.item.actions": PropsProbe }),
		);
		const group = screen.getByRole("group", { name: "Actions for Budget" });
		await expect.element(group).toBeVisible();
		expect(JSON.parse(group.element().textContent!)).toEqual(item);
		await expectNoAxeViolations(screen.container);
	});

	it("has no group without a plugin that adds something, or outside the app", async () => {
		const without = await show(runtimeWithSlots({}));
		expect(without.container.querySelector("[role=group]")).toBeNull();
		const outside = await show();
		expect(outside.container.querySelector("[role=group]")).toBeNull();
	});

	it("hides the group when the plugins have nothing to show for the item", async () => {
		const screen = await show(
			runtimeWithSlots({ "agenda.item.actions": Nothing }),
		);
		const group = screen.container.querySelector("[role=group]")!;
		expect(getComputedStyle(group).display).toBe("none");
	});
});
