import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import OwnRow from "../../../../tests/helpers/plugin-client/OwnRow.svelte";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithOverrides } from "../../../../tests/helpers/plugin-client/slots.ts";
import Page from "./+page.svelte";

useLocale("en");

const rows = [
	{
		id: "5c7e4d2a-0000-4000-8000-000000000001",
		slug: "board-2026-12-24",
		status: "planned",
		typeName: "Board",
		typeShortName: "Board",
		hasInternal: true,
		date: "2026-12-24 19:00",
	},
];

const data = {
	rows,
	total: 1,
	page: 1,
	pages: 1,
	query: "",
	types: [
		{
			id: "5c7e4d2a-0000-4000-8000-0000000000aa",
			name: "Board",
			shortName: "Board",
			selected: false,
		},
	],
	statuses: [
		{ value: "planned", selected: false },
		{ value: "in-progress", selected: false },
		{ value: "draft", selected: false },
		{ value: "publishing", selected: false },
		{ value: "published", selected: false },
	],
	filters: { type: "", status: "", from: "", to: "" },
	canCreate: true,
};

describe("the protocol list page", () => {
	it("lists the protocols with links to their pages, their types and statuses", async () => {
		const screen = await render(Page, { data } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Protocols" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "board-2026-12-24" }))
			.toHaveAttribute("href", "/protocols/board-2026-12-24");
		expect(screen.getByRole("row").nth(1).element().textContent).toContain(
			"Planned",
		);
		await expect
			.element(screen.getByRole("link", { name: "New protocol" }))
			.toHaveAttribute("href", "/protocols/new");
	});

	it("lets a plugin replace the rows of the table", async () => {
		const show = (row: unknown) =>
			render(Provide, {
				props: {
					runtime: runtimeWithOverrides({ ProtocolRow: row as never }),
					target: Page as never,
					props: { data },
				},
			});
		const own = await show(OwnRow);
		await expect
			.element(own.getByRole("link", { name: "Minutes of 2026-12-24 19:00" }))
			.toHaveAttribute("href", "/protocols/board-2026-12-24");
		expect(own.getByRole("row").all()).toHaveLength(2);
		await expectNoAxeViolationsInBothThemes(own.container);
		own.unmount();

		const probed = await show(PropsProbe);
		const probe = probed.container.querySelector("[data-props]")!;
		expect(JSON.parse(probe.textContent!)).toEqual({
			protocolId: rows[0]!.id,
			href: "/protocols/board-2026-12-24",
			slug: "board-2026-12-24",
			date: "2026-12-24 19:00",
			typeName: "Board",
			status: "planned",
			statusLabel: "Planned",
			hasInternal: true,
		});
	});

	it("names every status, and marks a protocol with internal parts", async () => {
		const statuses = ["in-progress", "draft", "publishing", "published"];
		const screen = await render(Page, {
			data: {
				...data,
				rows: statuses.map((status, index) => ({
					...rows[0]!,
					id: `5c7e4d2a-0000-4000-8000-00000000010${index}`,
					slug: `board-2026-12-2${index}`,
					status,
					hasInternal: index % 2 === 0,
				})),
				total: statuses.length,
			},
		} as never);
		for (const label of ["In progress", "Draft", "Publishing", "Published"]) {
			expect(screen.container.textContent).toContain(label);
		}
		expect(screen.container.textContent).toContain("Internal");
	});

	it("offers no create link to a reader who may create no protocol, and keeps the chosen type", async () => {
		const screen = await render(Page, {
			data: {
				...data,
				canCreate: false,
				types: [{ ...data.types[0]!, selected: true }],
				filters: { ...data.filters, type: data.types[0]!.id },
			},
		} as never);
		expect(screen.container.textContent).not.toContain("New protocol");
		const type = screen.container.querySelector<HTMLSelectElement>(
			'select[name="type"]',
		);
		expect(type?.value).toBe(data.types[0]!.id);
	});

	it("keeps the chosen filters when the page is updated", async () => {
		const screen = await render(Page, { data } as never);
		await screen.rerender({
			data: {
				...data,
				types: data.types.map((type) => ({ ...type, selected: true })),
				statuses: data.statuses.map((status) => ({
					...status,
					selected: status.value === "planned",
				})),
			},
		} as never);
		const type = screen.container.querySelector<HTMLSelectElement>(
			'select[name="type"]',
		);
		expect(type?.value).toBe(data.types[0]!.id);
		const status = screen.container.querySelector<HTMLSelectElement>(
			'select[name="status"]',
		);
		expect(status?.value).toBe("planned");
	});

	it("renders an option without a value as an empty value (Svelte's fallback)", async () => {
		const screen = await render(Page, {
			data: {
				...data,
				types: [
					{ id: undefined, name: "Broken", shortName: "?", selected: false },
				],
				statuses: [{ value: undefined, selected: false }],
			},
		} as never);
		const type = screen.container.querySelector<HTMLSelectElement>(
			'select[name="type"]',
		);
		const status = screen.container.querySelector<HTMLSelectElement>(
			'select[name="status"]',
		);
		expect(type?.options[type.options.length - 1]?.value).toBe("");
		expect(status?.options[status.options.length - 1]?.value).toBe("");
	});

	it("says so when no protocol matches", async () => {
		const screen = await render(Page, {
			data: { ...data, rows: [], total: 0 },
		} as never);
		await expect
			.element(screen.getByText("No protocols match these filters."))
			.toBeVisible();
	});

	it("keeps the filters' values and has no accessibility violations", async () => {
		const screen = await render(Page, {
			data: {
				...data,
				statuses: data.statuses.map((status) => ({
					...status,
					selected: status.value === "planned",
				})),
				filters: { ...data.filters, status: "planned" },
			},
		} as never);
		const status = screen.container.querySelector<HTMLSelectElement>(
			'select[name="status"]',
		);
		expect(status?.value).toBe("planned");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says that a protocol was deleted when it opens after a deletion", async () => {
		const screen = await render(Page, {
			data: { ...data, deleted: true },
		} as never);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The protocol was deleted.");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
