import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import client from "./client.ts";
import type { ResultsDto } from "./actions.ts";
import SearchPage from "./SearchPage.svelte";
import type { SearchPageData } from "./page.ts";

vi.mock("@tingbok/plugin-sdk/i18n", async (importOriginal) => {
	const original =
		await importOriginal<typeof import("@tingbok/plugin-sdk/i18n")>();
	return {
		...original,
		messageByKey: (key: string) =>
			key === "builtin:search/known"
				? () => "Known kind"
				: original.messageByKey(key),
	};
});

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

const KINDS: ResultsDto["kinds"] = [
	{ id: "builtin:search/protocol", label: "Protocol", icon: "", facets: [] },
	{
		id: "builtin:todos/todo",
		label: "Todo",
		icon: "",
		facets: [
			{
				key: "status",
				label: "Status",
				type: "enum",
				options: [
					{ value: "open", label: "Open" },
					{ value: "done", label: "Done" },
				],
			},
			{ key: "assignees", label: "Assignees", type: "handle", options: [] },
			{ key: "tags", label: "Tags", type: "tags", options: [] },
			{ key: "due", label: "Due date", type: "date", options: [] },
			{ key: "draft", label: "Draft", type: "boolean", options: [] },
		],
	},
];
const TYPES = [
	{ id: "board", name: "Board" },
	{ id: "club", name: "Club" },
];

const results = (over: Partial<ResultsDto> = {}): ResultsDto => ({
	rows: [
		{
			id: 1,
			sourceKey: "builtin:search/protocol:p-1",
			facets: {},
			kind: "builtin:search/protocol",
			kindLabel: "Protocol",
			kindIcon: "",
			access: "public",
			title: "Budget meeting",
			url: "/protocols/p-1",
			date: "2026-03-10",
			badges: [{ label: "Draft", icon: "pin" }],
			snippet: [
				{ text: "The ", match: false },
				{ text: "rats", match: true },
			],
		},
		{
			id: 2,
			sourceKey: "builtin:search/attachment:a-1",
			facets: {},
			kind: "builtin:search/attachment",
			kindLabel: "Attachment",
			kindIcon: "",
			access: "internal",
			title: "Locked file",
			badges: [],
			snippet: [],
		},
	],
	total: 25,
	page: 2,
	pages: 2,
	counts: { "builtin:search/protocol": 1 },
	kinds: KINDS,
	types: TYPES,
	...over,
});

const mount = (data: SearchPageData) =>
	mountPluginComponent({
		pluginId: "builtin:search",
		entry: client,
		target: SearchPage,
		props: { data },
		answers: {},
	});

describe("the search page", () => {
	it("is a GET form that shows the request, its results and the links to the other pages", async () => {
		const { screen } = await mount({
			params: { q: "rat", kind: "", from: "2026-01-01", to: "" },
			output: results(),
		});
		await settle();
		const form = screen.getByRole("search").element() as HTMLFormElement;
		expect(form.method).toBe("get");
		expect(form.querySelector<HTMLInputElement>('input[name="q"]')?.value).toBe(
			"rat",
		);
		expect(
			form.querySelector<HTMLInputElement>('input[name="from"]')?.value,
		).toBe("2026-01-01");
		await expect.element(screen.getByText("25 results")).toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Budget meeting" }))
			.toHaveAttribute("href", "/protocols/p-1");
		await expect.element(screen.getByText("Locked file")).toBeVisible();
		await expect.element(screen.getByText("rats")).toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Previous page" }))
			.toHaveAttribute("href", "?q=rat&from=2026-01-01&page=1");
		await expect.element(screen.getByText("Page 2 of 2")).toBeVisible();
		// The badge is drawn with its icon; the icon's name is not a text of the page.
		expect(screen.container.querySelectorAll("li svg")).toHaveLength(1);
		expect(screen.getByText("pin").query()).toBeNull();
	});

	it("shows the reason a query did not run, and nothing for a visit without a query", async () => {
		const refused = await mount({
			params: { q: "" },
			notice: "Enter a search text or choose a filter.",
		});
		await expect
			.element(
				refused.screen.getByText("Enter a search text or choose a filter."),
			)
			.toBeVisible();
	});

	it("says so when nothing matched", async () => {
		const { screen } = await mount({
			params: { q: "zzz" },
			output: results({ rows: [], total: 0, pages: 1, page: 1 }),
		});
		await expect
			.element(
				screen.getByText("Nothing matched. Try other words or a filter."),
			)
			.toBeVisible();
	});

	it("links to the next page, and not to a previous one, on the first page", async () => {
		const { screen } = await mount({
			params: { q: "rat" },
			output: results({ page: 1, pages: 2 }),
		});
		await settle();
		await expect
			.element(screen.getByRole("link", { name: "Next page" }))
			.toHaveAttribute("href", "?q=rat&page=2");
		expect(screen.getByRole("link", { name: "Previous page" }).all()).toEqual(
			[],
		);
	});

	it("reads a result kind whose label is a message as that message", async () => {
		const { screen } = await mount({
			params: { q: "rat" },
			output: results({
				rows: [
					{
						id: 3,
						sourceKey: "builtin:search/known:3",
						facets: {},
						kind: "builtin:search/known",
						kindLabel: "builtin:search/known",
						kindIcon: "",
						access: "public",
						title: "Known row",
						badges: [],
						snippet: [],
					},
				],
				total: 1,
				page: 1,
				pages: 1,
				kinds: [
					{
						id: "builtin:search/known",
						label: "builtin:search/known",
						icon: "",
						facets: [],
					},
				],
			}),
		});
		await settle();
		await expect.element(screen.getByText("Known kind").last()).toBeVisible();
		// The filter names the kind the same way.
		await expect
			.element(screen.getByRole("checkbox", { name: "Known kind (0)" }))
			.toBeVisible();
	});

	it("has no accessibility violations in light and dark themes", async () => {
		const { screen } = await mount({
			params: { q: "rat" },
			output: results(),
		});
		await settle();
		await expectNoAxeViolationsInBothThemes(document.body);
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toBeVisible();
	});
	it("shows the form alone for a visit without a query or results", async () => {
		const { screen } = await mount({ params: { q: "" } });
		await settle();
		expect(screen.getByRole("search").element()).toBeTruthy();
		expect(document.querySelector('[role="status"]')).toBeNull();
	});

	it("offers a visitor no kinds, and no meeting type when none may be read", async () => {
		const { screen } = await mount({
			params: { q: "rat" },
			output: results({ kinds: [], types: [] }),
		});
		await settle();
		expect(screen.getByRole("checkbox").all()).toEqual([]);
		expect(screen.getByRole("combobox").all()).toEqual([]);
	});

	it("offers the filters before there is a search, without counts and results", async () => {
		const { screen } = await mount({
			params: {},
			output: { kinds: KINDS, types: TYPES },
		});
		await settle();
		await expect
			.element(screen.getByRole("checkbox", { name: "Todo", exact: true }))
			.not.toBeChecked();
		await expect
			.element(screen.getByRole("combobox", { name: "Meeting type" }))
			.toHaveValue("");
		expect(document.querySelector('p[role="status"]')).toBeNull();
	});

	it("ticks the kinds of the request, and names the number of results of each", async () => {
		const { screen } = await mount({
			params: {
				q: "rat",
				kind: "builtin:search/protocol,builtin:todos/todo",
				type: "club",
			},
			output: results(),
		});
		await expect
			.element(screen.getByRole("checkbox", { name: "Protocol (1)" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("checkbox", { name: "Todo (0)" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("combobox", { name: "Meeting type" }))
			.toHaveValue("club");
		// Two kinds have no filters in common.
		expect(screen.getByText("More filters: Todo").query()).toBeNull();
	});

	it("shows the filters of a kind while it is the only one ticked", async () => {
		const { screen } = await mount({
			params: { q: "rat" },
			output: results(),
		});
		const filters = screen.getByRole("group", { name: "More filters: Todo" });
		await screen.getByRole("checkbox", { name: "Todo (0)" }).click();
		await expect.element(filters).toBeVisible();
		await screen.getByRole("checkbox", { name: "Protocol (1)" }).click();
		await expect.element(filters).not.toBeInTheDocument();
		await screen.getByRole("checkbox", { name: "Todo (0)" }).click();
		// Protocols declare no filters here, so there is no empty group.
		await settle();
		expect(screen.getByText(/More filters/).query()).toBeNull();
	});

	it("sends the filters of the kind as it received them, and keeps them on the other pages", async () => {
		const params = {
			q: "rat",
			kind: "builtin:todos/todo",
			"facet.status": "open",
			"facet.assignees": "anna",
			"facet.tags": "budget,garden",
			"facet.due.from": "2026-01-01",
			"facet.due.to": "2026-02-01",
			"facet.draft": "false",
			page: "2",
		};
		const { screen } = await mount({ params, output: results() });
		await settle();
		const form = screen.getByRole("search").element() as HTMLFormElement;
		const sent = [...new FormData(form)].filter(([, value]) => value !== "");
		expect(Object.fromEntries(sent)).toEqual({
			q: "rat",
			kind: "builtin:todos/todo",
			"facet.status": "open",
			"facet.assignees": "anna",
			"facet.tags": "budget,garden",
			"facet.due.from": "2026-01-01",
			"facet.due.to": "2026-02-01",
			"facet.draft": "false",
		});
		const href = screen
			.getByRole("link", { name: "Previous page" })
			.element()
			.getAttribute("href")!;
		expect(Object.fromEntries(new URLSearchParams(href))).toEqual({
			...params,
			page: "1",
		});
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("shows a date range that a link gives in one parameter", async () => {
		const { screen } = await mount({
			params: { kind: "builtin:todos/todo", "facet.due": "2026-01-01," },
			output: results(),
		});
		await expect
			.element(screen.getByRole("textbox", { name: "Due date, from" }))
			.toHaveValue("2026-01-01");
		await expect
			.element(screen.getByRole("textbox", { name: "Due date, to" }))
			.toHaveValue("");
	});
});
