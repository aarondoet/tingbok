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
		items: [
			{
				kind: "block",
				plugin: "builtin:todos",
				lang: "todo",
				attributes: { status: "open" },
				body: "Call the venue",
			},
		],
	},
];

const page = { items, protocolId: "p-1", version: "internal" } as const;

describe("the read-only outline of a protocol", () => {
	it("renders each agenda item as a details element, open or closed as the outline says", async () => {
		const screen = await render(OutlineView, page);
		const details = [...screen.container.querySelectorAll("details")];
		expect(details.map((element) => element.open)).toEqual([true, false]);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Welcome" }))
			.toBeInTheDocument();
		expect(screen.container.textContent).toContain("Hello there");
	});

	it("shows the other headings, and a block without a view in its plain form", async () => {
		const screen = await render(OutlineView, page);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Intro" }))
			.toBeInTheDocument();
		const text = screen.container.querySelector("[role=group]")!.textContent;
		expect(text).toContain("Call the venue");
		expect(text).not.toContain("```");
	});

	it("shows an internal part with its title and what is in it", async () => {
		const screen = await render(OutlineView, {
			...page,
			items: [
				{
					kind: "internal",
					title: "Personnel",
					items: [
						{
							kind: "block",
							plugin: "builtin:todos",
							lang: "todo",
							attributes: {},
							body: "Raise the pay",
						},
					],
				},
				{ kind: "internal", items: [] },
			],
		});
		const part = screen.getByRole("group", {
			name: "Internal part: Personnel",
		});
		await expect.element(part.getByText("Raise the pay")).toBeInTheDocument();
		await expect
			.element(
				screen.getByRole("group", { name: "Internal part", exact: true }),
			)
			.toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("has no accessibility violations", async () => {
		const screen = await render(OutlineView, page);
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
		const show = (actions?: { canEdit: boolean }) =>
			render(Provide, {
				props: {
					runtime: runtimeWithSlots({ "agenda.item.actions": PropsProbe }),
					target: OutlineView as never,
					props: { ...page, items: agenda, actions },
				},
			});
		const onPage = await show({ canEdit: false });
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
