import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import client from "./client.ts";
import ProtocolTodos from "./ProtocolTodos.svelte";
import { todoDto } from "./testing.ts";
import TodosBlock from "./TodosBlock.svelte";
import TodosWidget from "./TodosWidget.svelte";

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

const fail = () => {
	throw new Error("no");
};

const mount = (
	target: unknown,
	answers: Record<string, (input: unknown) => unknown>,
	props: Record<string, unknown> = {},
) =>
	mountPluginComponent({
		pluginId: "builtin:todos",
		entry: client,
		target: target as typeof ProtocolTodos,
		props,
		answers,
	});

const options = {
	agenda: [
		{ anchor: "old", title: "Old business" },
		{ anchor: "new", title: "New business" },
	],
	count: 2,
};

describe("the todos of a protocol", () => {
	it("lists them and offers no carry-over to a reader", async () => {
		const { screen } = await mount(
			ProtocolTodos,
			{ ofProtocol: () => ({ todos: [todoDto()] }) },
			{ protocolId: "p-1" },
		);
		await expect
			.element(screen.getByRole("link", { name: "T-1" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /Insert open todos/ }))
			.not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("inserts the open todos under the chosen agenda item and reloads", async () => {
		const { screen, call } = await mount(
			ProtocolTodos,
			{
				ofProtocol: () => ({ todos: [] }),
				carryOptions: () => options,
				carryOver: () => ({ added: 2 }),
			},
			{ protocolId: "p-1", canEdit: true },
		);
		await expect
			.element(screen.getByText("No todos in this protocol."))
			.toBeVisible();
		await screen.getByRole("button", { name: /Insert open todos/ }).click();
		await expect.element(screen.getByText("Todos to insert: 2")).toBeVisible();
		await expectNoAxeViolations();
		await screen
			.getByRole("combobox", { name: "Agenda item" })
			.selectOptions("new");
		await screen.getByRole("button", { name: "Insert", exact: true }).click();
		await settle();
		expect(call).toHaveBeenCalledWith("builtin:todos", "carryOver", {
			protocolId: "p-1",
			anchor: "new",
		});
		expect(
			call.mock.calls.filter((entry) => entry[1] === "ofProtocol"),
		).toHaveLength(2);
	});

	it("says when there is nothing to carry over, and can be left", async () => {
		const { screen } = await mount(
			ProtocolTodos,
			{
				ofProtocol: () => ({ todos: [] }),
				carryOptions: () => ({ agenda: [], count: 0 }),
			},
			{ protocolId: "p-1", canEdit: true },
		);
		await screen.getByRole("button", { name: /Insert open todos/ }).click();
		await expect.element(screen.getByText(/are missing here/)).toBeVisible();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Cancel" }))
			.not.toBeInTheDocument();
	});

	it("reports failures of the list, of the question and of the insert", async () => {
		const { screen } = await mount(
			ProtocolTodos,
			{ ofProtocol: fail, carryOptions: fail },
			{ protocolId: "p-1", canEdit: true },
		);
		await expect
			.element(screen.getByText("The todos could not be loaded."))
			.toBeVisible();
		await screen.getByRole("button", { name: /Insert open todos/ }).click();
		await expect
			.element(screen.getByText("The todos could not be inserted."))
			.toBeVisible();
		screen.unmount();

		const second = await mount(
			ProtocolTodos,
			{
				ofProtocol: () => ({ todos: [] }),
				carryOptions: () => options,
				carryOver: fail,
			},
			{ protocolId: "p-1", canEdit: true },
		);
		await second.screen
			.getByRole("button", { name: /Insert open todos/ })
			.click();
		await second.screen
			.getByRole("button", { name: "Insert", exact: true })
			.click();
		await expect
			.element(second.screen.getByText("The todos could not be inserted."))
			.toBeVisible();
	});
});

describe("the dashboard widget", () => {
	it("shows the next five of the user's own todos", async () => {
		const todos = [1, 2, 3, 4, 5, 6].map((n) => todoDto({ id: `T-${n}` }));
		const { screen, call } = await mount(TodosWidget, {
			list: () => ({ people: true, types: [], todos }),
		});
		await expect
			.element(screen.getByRole("link", { name: "T-5" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "T-6" }))
			.not.toBeInTheDocument();
		expect(call.mock.calls[0]![2]).toEqual({
			scope: "mine",
			status: ["open", "in-progress", "waiting"],
		});
		await expectNoAxeViolations(screen.container);
	});

	it("says when the user has no open todos", async () => {
		const { screen } = await mount(TodosWidget, {
			list: () => ({ people: true, types: [], todos: [] }),
		});
		await expect
			.element(screen.getByText("Nothing open for you."))
			.toBeVisible();
	});

	it("is absent without the people plugin and says when it cannot load", async () => {
		const without = await mount(TodosWidget, {
			list: () => ({ people: false, types: [], todos: [] }),
		});
		await settle();
		await expect
			.element(without.screen.getByRole("heading", { name: "My todos" }))
			.not.toBeInTheDocument();
		without.screen.unmount();
		const failing = await mount(TodosWidget, { list: fail });
		await expect
			.element(failing.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});
});

describe("a todos block", () => {
	const answer = (over: object = {}) => ({
		invalid: false,
		assigneeIgnored: false,
		todos: [todoDto({ draft: true })],
		...over,
	});
	const props = { protocolId: "p-1", attributes: { tag: "garden" } };

	it("lists what the server matches, with a hint for an ignored filter", async () => {
		const { screen, call } = await mount(
			TodosBlock,
			{ query: () => answer({ assigneeIgnored: true }) },
			props,
		);
		await expect.element(screen.getByText("Draft")).toBeVisible();
		await expect.element(screen.getByText(/filter is ignored/)).toBeVisible();
		expect(call).toHaveBeenCalledWith("builtin:todos", "query", props);
		await expectNoAxeViolations(screen.container);
	});

	it("says when nothing matches, without a hint", async () => {
		const { screen } = await mount(
			TodosBlock,
			{ query: () => answer({ todos: [] }) },
			props,
		);
		await expect
			.element(screen.getByText("No todos of earlier protocols match."))
			.toBeVisible();
		await expect
			.element(screen.getByText(/filter is ignored/))
			.not.toBeInTheDocument();
	});

	it("keeps the answer to its latest settings", async () => {
		const calls: PromiseWithResolvers<unknown>[] = [];
		const { screen } = await mount(
			TodosBlock,
			{
				query: () => {
					const call = Promise.withResolvers<unknown>();
					calls.push(call);
					return call.promise;
				},
			},
			props,
		);
		for (const tag of ["shed", "fence"]) {
			// `rerender` takes the props of the wrapper, whose own `props` go to the block.
			await screen.rerender({
				props: { props: { protocolId: "p-1", attributes: { tag } } },
			} as never);
		}
		await settle();
		expect(calls).toHaveLength(3);
		calls[2]!.resolve(answer({ todos: [todoDto({ id: "T-3" })] }));
		calls[0]!.resolve(answer());
		calls[1]!.reject(new Error("no"));
		await settle();
		await expect
			.element(screen.getByRole("link", { name: "T-3" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "T-1" }))
			.not.toBeInTheDocument();
	});

	it("says when its settings are invalid and when it cannot load", async () => {
		const invalid = await mount(
			TodosBlock,
			{ query: () => answer({ invalid: true, todos: [] }) },
			props,
		);
		await expect
			.element(invalid.screen.getByText(/settings of this block/))
			.toBeVisible();
		invalid.screen.unmount();
		const failing = await mount(TodosBlock, { query: fail }, props);
		await expect
			.element(failing.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});
});
