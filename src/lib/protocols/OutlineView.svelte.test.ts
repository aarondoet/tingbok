import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import PropsProbe from "../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../tests/helpers/plugin-client/slots.ts";
import type { OutlineItem } from "./outline.ts";
import OutlineView from "./OutlineView.svelte";

useLocale("en");

const items: OutlineItem[] = [
	{ kind: "heading", level: 1, title: "Intro" },
	{
		kind: "section",
		level: 2,
		title: "Welcome",
		open: true,
		items: [
			{
				kind: "html",
				nodes: [{ type: "text", value: "Hello there" }] as never,
			},
		],
	},
	{
		kind: "section",
		level: 2,
		title: "Minutes",
		open: false,
		items: [{ kind: "source", source: "```todo\nx\n```" }],
	},
];

describe("the read-only outline of a protocol", () => {
	it("renders each agenda item as a details element, open or closed as the outline says", async () => {
		const screen = await render(OutlineView, { items });
		const details = [...screen.container.querySelectorAll("details")];
		expect(details.map((element) => element.open)).toEqual([true, false]);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Welcome" }))
			.toBeInTheDocument();
		expect(screen.container.textContent).toContain("Hello there");
	});

	it("shows the other headings and the fences as text", async () => {
		const screen = await render(OutlineView, { items });
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Intro" }))
			.toBeInTheDocument();
		expect(screen.container.querySelector("pre")?.textContent).toContain(
			"todo",
		);
	});

	it("has no accessibility violations", async () => {
		const screen = await render(OutlineView, { items });
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows what plugins add to each agenda item on the protocol's page, and nowhere else", async () => {
		const agenda: OutlineItem[] = [
			{
				kind: "section",
				level: 2,
				title: "Welcome",
				anchor: "welcome",
				open: true,
				items: [
					{
						kind: "section",
						level: 3,
						title: "Greeting",
						open: true,
						items: [],
					},
				],
			},
		];
		const show = (protocol?: { id: string; canEdit: boolean }) =>
			render(Provide, {
				props: {
					runtime: runtimeWithSlots({ "agenda.item.actions": PropsProbe }),
					target: OutlineView as never,
					props: { items: agenda, protocol },
				},
			});
		const onPage = await show({ id: "p-1", canEdit: false });
		const probes = [...onPage.container.querySelectorAll("[data-props]")];
		expect(probes.map((probe) => JSON.parse(probe.textContent!))).toEqual([
			{
				protocolId: "p-1",
				anchor: "welcome",
				title: "Welcome",
				canEdit: false,
			},
		]);
		await expectNoAxeViolationsInBothThemes(onPage.container);
		const elsewhere = await show();
		expect(elsewhere.container.querySelector("[data-props]")).toBeNull();
	});
});
