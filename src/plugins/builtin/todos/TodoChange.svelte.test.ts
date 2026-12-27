import { defineClient } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { Component } from "svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import FixtureList from "../../../../tests/fixtures/plugins/example-surface/TodoList.svelte";
import FixtureRow from "../../../../tests/fixtures/plugins/example-surface/TodoRow.svelte";
import { toasts } from "../../../../packages/plugin-sdk/src/ui/toast.svelte.ts";
import AllTodosPage from "./AllTodosPage.svelte";
import client from "./client.ts";
import MyTodosPage from "./MyTodosPage.svelte";
import SharedTodo from "./SharedTodo.svelte";
import SharedTodos from "./SharedTodos.svelte";
import { detail, placeDto, todoDto } from "./testing.ts";
import TodoPage from "./TodoPage.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

beforeEach(() => {
	toasts.length = 0;
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => setContextProvider(() => undefined));

const STATUS_ONLY = { status: true, edit: false };
const ALL = { status: true, edit: true };
const refused = (message: string) =>
	Object.assign(new Error("400"), {
		body: { code: "action-refused", message },
	});

const mount = (
	target: unknown,
	answers: Answers,
	props: Record<string, unknown> = {},
	enabled: { pluginId: string; entry: unknown }[] = [],
) =>
	mountPluginComponent({
		pluginId: "builtin:todos",
		entry: client,
		target: target as Component,
		props,
		answers,
		enabled,
	});
const texts = () => toasts.map(({ kind, text }) => [kind, text]);

describe("the status in a list", () => {
	const mine = { direct: true, groups: [] };
	const list = (todos: unknown[]) => () => ({ people: true, types: [], todos });

	it("is a menu for whoever may change it, and the row shows the new status at once", async () => {
		const { screen, call } = await mount(MyTodosPage, {
			list: list([
				todoDto({ may: STATUS_ONLY, mine, due: "2026-04-01" }),
				todoDto({ id: "T-2", mine }),
			]),
			change: () => ({
				todo: todoDto({ status: "resolved", may: STATUS_ONLY }),
			}),
		});
		const menu = screen.getByRole("button", { name: "Status of T-1: Open" });
		await expect.element(menu).toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /^Status of T-2/ }))
			.not.toBeInTheDocument();
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
		await menu.click();
		// The status it has is not offered again.
		expect(
			screen
				.getByRole("menuitem")
				.all()
				.map((item) => item.element().textContent!.trim()),
		).toEqual(["In progress", "Waiting", "Done", "Closed"]);
		await expectNoAxeViolations(screen.container);
		await screen.getByRole("menuitem", { name: "Done" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Status of T-1: Done" }))
			.toBeVisible();
		expect(call).toHaveBeenCalledWith("builtin:todos", "change", {
			id: "T-1",
			change: { status: "resolved" },
		});
		expect(texts()).toEqual([["success", "T-1: Done"]]);
		// What only the list says stays; a date that is gone goes.
		expect(screen.getByText("Assigned to you").all()).toHaveLength(2);
		await expect.element(screen.getByText(/^Due 2026/)).not.toBeInTheDocument();
	});

	it("works with the keyboard and gives the focus back", async () => {
		const { screen, call } = await mount(AllTodosPage, {
			list: list([todoDto({ may: STATUS_ONLY })]),
			change: () => ({
				todo: todoDto({ status: "waiting", may: STATUS_ONLY }),
			}),
		});
		const menu = screen.getByRole("button", { name: /^Status of T-1/ });
		await expect.element(menu).toBeVisible();
		(menu.element() as HTMLElement).focus();
		await userEvent.keyboard("{Enter}");
		await userEvent.keyboard("{ArrowDown}{Enter}");
		await settle();
		expect(call.mock.lastCall![2]).toEqual({
			id: "T-1",
			change: { status: "waiting" },
		});
		await expect.element(menu).toHaveFocus();
		await expect
			.element(menu)
			.toHaveAttribute("aria-label", "Status of T-1: Waiting");
	});

	it("says why a change was refused, and leaves the status as it is", async () => {
		let thrown: unknown = refused("The board has to agree.");
		const { screen } = await mount(AllTodosPage, {
			list: list([todoDto({ may: STATUS_ONLY })]),
			change: () => {
				if (thrown === undefined) return {};
				throw thrown;
			},
		});
		const choose = async () => {
			await screen.getByRole("button", { name: /^Status of T-1/ }).click();
			await screen.getByRole("menuitem", { name: "Done" }).click();
			await settle();
		};
		await choose();
		thrown = new Error("no");
		await choose();
		// The todo is gone for this reader since: the row stays until the list is loaded again.
		thrown = undefined;
		await choose();
		expect(texts()).toEqual([
			["error", "The board has to agree."],
			["error", "The todo could not be changed."],
			["success", "T-1: Done"],
		]);
		await expect
			.element(screen.getByRole("button", { name: "Status of T-1: Open" }))
			.toBeVisible();
	});
});

describe("a todo's own page", () => {
	const params = { params: { id: "T-2" } };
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
		may: ALL,
	});

	it("shows what was changed outside of the protocols, by whom and to what", async () => {
		const { screen } = await mount(
			TodoPage,
			{
				get: () =>
					detail({
						todo: { ...full, may: STATUS_ONLY },
						places: [placeDto()],
						changes: [
							{
								at: "2026-03-10T14:30",
								by: "Anna",
								status: "waiting",
								assignees: full.assignees,
								start: "2026-03-01",
								due: "2026-04-01",
								since: "2026-03-05",
								waiting: "the paint",
								tags: ["garden", "shed"],
							},
							{
								at: "2026-03-11T09:00",
								plugin: "example:bot",
								assignees: [],
								start: null,
								due: null,
								since: null,
								waiting: null,
								tags: [],
							},
						],
					}),
			},
			params,
		);
		const section = screen.getByRole("region", {
			name: "Changed outside of protocols",
		});
		await expect.element(section).toBeVisible();
		const [first, second] = section.getByRole("listitem").all();
		for (const text of [
			"Anna",
			"Status: Waiting",
			"Assigned to: Anna Bauer",
			/^Starts/,
			/^Due/,
			/^Since/,
			"Waiting for: the paint",
			"Tags: garden, shed",
		]) {
			await expect.element(first!.getByText(text)).toBeVisible();
		}
		await expect
			.element(second!.getByText("through example:bot"))
			.toBeVisible();
		for (const field of [
			"Assigned to",
			"Start date",
			"Due date",
			"Waiting since",
			"Waiting for",
			"Tags",
		]) {
			await expect
				.element(second!.getByText(`${field}: removed`))
				.toBeVisible();
		}
		await expect
			.element(screen.getByRole("button", { name: "Change" }))
			.not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("shows the changes in the history of a list as well", async () => {
		const { screen } = await mount(AllTodosPage, {
			list: () => ({ people: true, types: [], todos: [todoDto()] }),
			get: () =>
				detail({ changes: [{ at: "2026-03-10T14:30", status: "open" }] }),
		});
		await screen.getByRole("button", { name: "History of T-1" }).click();
		await expect
			.element(screen.getByText("Changed outside of protocols"))
			.toBeVisible();
		await expect.element(screen.getByText("Status: Open")).toBeVisible();
	});

	it("is loaded again after the status was changed", async () => {
		let status: "waiting" | "resolved" = "waiting";
		const { screen, call } = await mount(
			TodoPage,
			{
				get: () => detail({ todo: { ...full, status } }),
				change: () => {
					status = "resolved";
					return { todo: { ...full, status } };
				},
			},
			params,
		);
		await screen
			.getByRole("button", { name: "Status of T-2: Waiting" })
			.click();
		await screen.getByRole("menuitem", { name: "Done" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Status of T-2: Done" }))
			.toBeVisible();
		expect(call.mock.calls.filter(([, name]) => name === "get")).toHaveLength(
			2,
		);
	});

	it("changes the other fields in a dialog, and sends only what was changed", async () => {
		const people = [
			{ personId: "P-2", displayName: "Ben Keller", handle: "ben" },
			{ personId: "P-3", displayName: "No Handle" },
		];
		const groups = [
			{ groupId: "G-1", displayName: "Workgroup", handle: "workgroup" },
		];
		const { screen, call } = await mount(
			TodoPage,
			{
				get: () => detail({ todo: full }),
				change: () => ({ todo: full }),
				pickPeople: () => ({ people, groups }),
			},
			params,
		);
		const button = screen.getByRole("button", { name: "Change" });
		await button.click();
		const dialog = screen.getByRole("dialog", { name: "Change T-2" });
		await expect.element(dialog).toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
		const assignees = dialog.getByRole("combobox", { name: "Assigned to" });
		await assignees.click();
		await expect
			.element(dialog.getByRole("option", { name: "Workgroup" }))
			.toBeVisible();
		await expect
			.element(dialog.getByRole("option", { name: "No Handle" }))
			.not.toBeInTheDocument();
		await dialog.getByRole("option", { name: "Ben Keller" }).click();
		await userEvent.tab();
		await dialog.getByRole("textbox", { name: "Due date" }).fill("");
		await dialog.getByRole("textbox", { name: "Waiting for" }).fill(" ");
		await dialog.getByRole("textbox", { name: "Tags" }).fill("garden, shed,");
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		const changes = () =>
			call.mock.calls.filter(([, name]) => name === "change");
		expect(changes().map(([, , input]) => input)).toEqual([
			{
				id: "T-2",
				change: {
					assignees: ["anna", "ben"],
					tags: ["garden", "shed"],
					due: null,
					waiting: null,
				},
			},
		]);
		expect(texts()).toEqual([["success", "Saved."]]);
		await expect.element(button).toHaveFocus();

		// Saving without a change asks nothing of the server, and cancelling keeps nothing.
		await button.click();
		await dialog.getByRole("textbox", { name: "Waiting for" }).fill("nothing");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await button.click();
		await expect
			.element(dialog.getByRole("textbox", { name: "Waiting for" }))
			.toHaveValue("the paint");
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(changes()).toHaveLength(1);
	});

	it("keeps the dialog open with the reason when the change is refused, and offers no assignees without people", async () => {
		const { screen } = await mount(
			TodoPage,
			{
				get: () =>
					detail({
						todo: todoDto({ id: "T-2", may: ALL }),
						people: false,
					}),
				change: () => {
					throw refused("Not before the meeting.");
				},
			},
			params,
		);
		await screen.getByRole("button", { name: "Change" }).click();
		const dialog = screen.getByRole("dialog", { name: "Change T-2" });
		await expect
			.element(dialog.getByRole("combobox", { name: "Assigned to" }))
			.not.toBeInTheDocument();
		await dialog
			.getByRole("textbox", { name: "Start date" })
			.fill("2026-05-01");
		await dialog
			.getByRole("textbox", { name: "Waiting since" })
			.fill("2026-05-02");
		await userEvent.tab();
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect
			.element(dialog.getByText("Not before the meeting."))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});
});

describe("what other plugins use", () => {
	const listed = (id: string) => ({
		people: true,
		types: [],
		todos: [todoDto({ id })],
	});

	it("shares one todo and a filtered list", async () => {
		const one = await mount(
			SharedTodo,
			{ list: () => listed("T-7") },
			{ id: "T-7" },
		);
		await expect
			.element(one.screen.getByRole("list", { name: "Todo T-7" }))
			.toBeVisible();
		expect(one.call.mock.lastCall![2]).toEqual({ scope: "all", id: "T-7" });
		one.screen.unmount();

		const many = await mount(
			SharedTodos,
			{ list: (input) => listed((input as { tag: string }).tag) },
			{ label: "For the hall", tag: "T-8", mine: true, compact: true },
		);
		const show = (tag: string) =>
			many.screen.rerender({
				props: {
					props: { label: "For the hall", tag, mine: true, compact: true },
				},
			} as never);
		await expect
			.element(many.screen.getByRole("list", { name: "For the hall" }))
			.toBeVisible();
		expect(many.call.mock.lastCall![2]).toEqual({ scope: "mine", tag: "T-8" });
		// The same question is not asked twice; another one is.
		await show("T-8");
		await settle();
		expect(many.call).toHaveBeenCalledTimes(1);
		await show("T-9");
		await expect
			.element(many.screen.getByRole("link", { name: "T-9" }))
			.toBeVisible();
		many.screen.unmount();
		const everyones = await mount(
			SharedTodos,
			{ list: () => ({ people: true, types: [], todos: [] }) },
			{ label: "Open", status: ["open"], assignee: "anna", typeId: "board" },
		);
		await expect
			.element(everyones.screen.getByText("No todos match."))
			.toBeVisible();
		expect(everyones.call.mock.lastCall![2]).toEqual({
			scope: "all",
			status: ["open"],
			assignee: "anna",
			typeId: "board",
		});
	});

	it("shows only the answer to the latest question, and says when loading fails", async () => {
		const calls: PromiseWithResolvers<unknown>[] = [];
		const { screen } = await mount(
			SharedTodo,
			{
				list: () => {
					const call = Promise.withResolvers<unknown>();
					calls.push(call);
					return call.promise;
				},
			},
			{ id: "T-1" },
		);
		const show = (id: string) =>
			screen.rerender({ props: { props: { id } } } as never);
		await show("T-2");
		await show("T-3");
		await settle();
		calls[2]!.resolve(listed("T-3"));
		calls[0]!.resolve(listed("T-1"));
		calls[1]!.reject(new Error("no"));
		await settle();
		await expect
			.element(screen.getByRole("link", { name: "T-3" }))
			.toBeVisible();
		await show("T-4");
		await settle();
		calls[3]!.reject(new Error("no"));
		await expect
			.element(screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});

	it("lets another plugin add to a todo and replace the row and the list", async () => {
		const others = [
			{
				pluginId: "example:extension",
				entry: defineClient(({ ui }) => {
					ui.slot("builtin:todos/todo.actions", PropsProbe);
					ui.slot("builtin:todos/todo.page", PropsProbe);
					ui.override("builtin:todos/TodoRow", FixtureRow);
					ui.override("builtin:todos/TodoList", FixtureList);
				}),
			},
		];
		const full = todoDto({ id: "T-7", tags: ["garden"] });
		const all = await mount(
			AllTodosPage,
			{ list: () => ({ people: true, types: [], todos: [full] }) },
			{},
			others,
		);
		await expect
			.element(all.screen.getByText('{"todoId":"T-7"}'))
			.toBeVisible();
		// The row is the plugin's, around the original, and the list is a short one now.
		await expect.element(all.screen.getByRole("listitem")).toBeVisible();
		await expect
			.element(all.screen.getByText("#garden"))
			.not.toBeInTheDocument();
		all.screen.unmount();
		const page = await mount(
			TodoPage,
			{ get: () => detail({ todo: full }) },
			{ params: { id: "T-7" } },
			others,
		);
		await expect
			.element(page.screen.getByText('{"todoId":"T-7"}'))
			.toBeVisible();
	});
});
