import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import AllTodosPage from "./AllTodosPage.svelte";
import client from "./client.ts";
import MyTodosPage from "./MyTodosPage.svelte";
import { detail, placeDto, todoDto } from "./testing.ts";
import TodoPage from "./TodoPage.svelte";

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

const full = todoDto({
	id: "T-2",
	status: "waiting",
	start: "2026-03-01",
	due: "2026-04-01",
	since: "2026-03-05",
	waiting: "the paint",
	tags: ["garden"],
	assignees: [
		{ handle: "anna", name: "Anna Bauer", kind: "person", archived: false },
	],
	draft: true,
	mine: { direct: true, groups: ["Workgroup"] },
});

const listed = (people = true) => ({
	people,
	types: [{ id: "board", name: "Board", open: 2 }],
	todos: [
		todoDto({ mine: { direct: true, groups: [] } }),
		{ ...full, mine: { direct: false, groups: ["Workgroup"] } },
		// Someone else's, as "All todos" answers it.
		todoDto({ id: "T-3" }),
	],
});

const mount = (
	target: typeof AllTodosPage,
	answers: Record<string, (input: unknown) => unknown>,
	props: Record<string, unknown> = {},
) =>
	mountPluginComponent({
		pluginId: "builtin:todos",
		entry: client,
		target,
		props,
		answers,
	});

describe("All todos", () => {
	it("lists the todos with their state, counts per type and filters them", async () => {
		const { screen, call } = await mount(AllTodosPage, {
			list: () => listed(),
		});
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "All todos" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "T-2" }))
			.toHaveAttribute("href", "/x/builtin/todos/T-2");
		await expect.element(screen.getByText("Draft")).toBeVisible();
		await expect
			.element(screen.getByText("Assigned to: Anna Bauer"))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
		expect(call.mock.lastCall![2]).toEqual({
			scope: "all",
			status: ["open", "in-progress", "waiting"],
		});

		const type = screen.getByRole("button", { name: "Board: 2" });
		await type.click();
		await settle();
		expect(call.mock.lastCall![2]).toMatchObject({ typeId: "board" });
		await expect.element(type).toHaveAttribute("aria-pressed", "true");
		await type.click();
		await settle();
		expect(call.mock.lastCall![2]).not.toHaveProperty("typeId");

		await screen.getByRole("textbox", { name: /Assignee/ }).fill("anna");
		await screen.getByRole("textbox", { name: "Tag" }).fill("garden");
		await screen.getByRole("textbox", { name: "Due from" }).fill("2026-03-01");
		await screen.getByRole("textbox", { name: "Due until" }).fill("2026-05-01");
		await userEvent.tab();
		await screen.getByRole("combobox", { name: "Status" }).selectOptions("");
		await screen.getByRole("button", { name: "Apply" }).click();
		await settle();
		expect(call.mock.lastCall![2]).toEqual({
			scope: "all",
			assignee: "anna",
			tag: "garden",
			dueFrom: "2026-03-01",
			dueTo: "2026-05-01",
		});
		await screen
			.getByRole("combobox", { name: "Status" })
			.selectOptions("resolved");
		await screen.getByRole("button", { name: "Apply" }).click();
		await settle();
		expect(call.mock.lastCall![2]).toMatchObject({ status: ["resolved"] });
		await screen
			.getByRole("combobox", { name: "Meeting type" })
			.selectOptions("board");
		await screen.getByRole("button", { name: "Apply" }).click();
		await settle();
		expect(call.mock.lastCall![2]).toMatchObject({ typeId: "board" });
	});

	it("loads a todo's history when its button is used", async () => {
		const { screen, call } = await mount(AllTodosPage, {
			list: () => listed(),
			get: () => detail({ todo: todoDto(), places: [placeDto()] }),
		});
		await screen.getByRole("button", { name: "History of T-1" }).click();
		await expect
			.element(screen.getByRole("link", { name: "Board meeting" }))
			.toBeVisible();
		expect(call).toHaveBeenCalledWith("builtin:todos", "get", { id: "T-1" });
		await expectNoAxeViolations(screen.container);
	});

	it("says when the list or a history cannot be loaded", async () => {
		const failing = await mount(AllTodosPage, {
			list: () => {
				throw new Error("no");
			},
		});
		await expect
			.element(failing.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
		failing.screen.unmount();
		const history = await mount(AllTodosPage, {
			list: () => ({ people: false, types: [], todos: [todoDto()] }),
			get: () => {
				throw new Error("no");
			},
		});
		await history.screen
			.getByRole("button", { name: "History of T-1" })
			.click();
		await expect
			.element(history.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
		await expect
			.element(history.screen.getByRole("textbox", { name: /Assignee/ }))
			.not.toBeInTheDocument();
	});
});

describe("My todos", () => {
	it("tells direct assignments from those through a group", async () => {
		const { screen } = await mount(MyTodosPage, { list: () => listed() });
		await expect.element(screen.getByText("Assigned to you")).toBeVisible();
		await expect.element(screen.getByText("Through Workgroup")).toBeVisible();
		const reach = screen.getByRole("combobox", { name: "Assigned" });
		await reach.selectOptions("direct");
		await expect
			.element(screen.getByRole("link", { name: "T-2" }))
			.not.toBeInTheDocument();
		await reach.selectOptions("group");
		await expect
			.element(screen.getByRole("link", { name: "T-1" }))
			.not.toBeInTheDocument();
	});

	it("explains itself without the people plugin, and shows an empty list", async () => {
		const without = await mount(MyTodosPage, {
			list: () => ({ people: false, types: [], todos: [] }),
		});
		await expect
			.element(without.screen.getByText(/needs the people plugin/))
			.toBeVisible();
		without.screen.unmount();
		const empty = await mount(MyTodosPage, {
			list: () => ({ people: true, types: [], todos: [] }),
		});
		await expect
			.element(empty.screen.getByText("No todos match."))
			.toBeVisible();
	});
});

describe("A slow answer", () => {
	/** An action whose calls are answered by hand, in any order. */
	const held = () => {
		const calls: PromiseWithResolvers<unknown>[] = [];
		const answer = () => {
			const call = Promise.withResolvers<unknown>();
			calls.push(call);
			return call.promise;
		};
		return { calls, answer };
	};

	it("never replaces the answer of a later question in a list", async () => {
		const list = held();
		const { screen } = await mount(AllTodosPage, { list: list.answer });
		const apply = screen.getByRole("button", { name: "Apply" });
		await apply.click();
		await apply.click();
		expect(list.calls).toHaveLength(3);
		list.calls[2]!.resolve({
			people: true,
			types: [],
			todos: [todoDto({ id: "T-3" })],
		});
		list.calls[0]!.resolve(listed());
		list.calls[1]!.reject(new Error("no"));
		await settle();
		await expect
			.element(screen.getByRole("link", { name: "T-3" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "T-2" }))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByText("The todos could not be loaded."))
			.not.toBeInTheDocument();
	});

	it("never replaces the todo of a page that has moved on", async () => {
		const get = held();
		const { screen } = await mount(
			TodoPage as never,
			{ get: get.answer },
			{ params: { id: "T-1" } },
		);
		// `rerender` takes the props of the wrapper, whose own `props` go to the page.
		const show = (id: string) =>
			screen.rerender({ props: { props: { params: { id } } } } as never);
		await show("T-2");
		await show("T-3");
		await settle();
		expect(get.calls).toHaveLength(3);
		get.calls[2]!.resolve(
			detail({ todo: todoDto({ id: "T-3", body: "The newest" }) }),
		);
		get.calls[0]!.resolve(detail({ todo: full }));
		get.calls[1]!.reject(new Error("no"));
		await settle();
		await expect.element(screen.getByText("The newest")).toBeVisible();
		await expect
			.element(screen.getByText("The todos could not be loaded."))
			.not.toBeInTheDocument();
	});
});

describe("A todo's page", () => {
	it("leaves out what a todo does not say", async () => {
		const { screen } = await mount(
			TodoPage as never,
			{ get: () => detail({ todo: todoDto() }) },
			{ params: { id: "T-1" } },
		);
		await expect.element(screen.getByText("Paint the shed")).toBeVisible();
		for (const text of [
			/^Assigned to/,
			/^Starts/,
			/^Due/,
			/^Waiting/,
			"Draft",
		]) {
			await expect
				.element(screen.getByText(text, { exact: true }))
				.not.toBeInTheDocument();
		}
	});

	it("shows the todo and every protocol it appears in", async () => {
		const { screen } = await mount(
			TodoPage as never,
			{
				get: () =>
					detail({
						todo: full,
						places: [
							placeDto({
								status: "open",
								agendaTitle: "Garden",
								agendaAnchor: "garden",
								assignees: full.assignees,
								internal: true,
							}),
							placeDto({
								protocolId: "p-2",
								title: "Next",
								kind: "reference",
								draft: true,
							}),
						],
					}),
			},
			{ params: { id: "T-2" } },
		);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Todo T-2" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Board meeting" }))
			.toHaveAttribute("href", "/protocols/board-1#garden");
		await expect
			.element(screen.getByRole("link", { name: "Next" }))
			.toHaveAttribute("href", "/protocols/board-1");
		for (const text of [
			"Agenda item: Garden",
			"Status then: Open",
			"Internal",
			"Draft protocol",
			"Waiting for: the paint",
			"#garden",
		]) {
			await expect.element(screen.getByText(text)).toBeVisible();
		}
		await expectNoAxeViolations(screen.container);
	});

	it("says when there is no such todo and when loading fails", async () => {
		const missing = await mount(
			TodoPage as never,
			{ get: () => detail() },
			{ params: { id: "T-9" } },
		);
		await expect
			.element(missing.screen.getByText(/does not exist/))
			.toBeVisible();
		missing.screen.unmount();
		const failing = await mount(
			TodoPage as never,
			{
				get: () => {
					throw new Error("no");
				},
			},
			{ params: { id: "T-9" } },
		);
		await expect
			.element(failing.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});
});
