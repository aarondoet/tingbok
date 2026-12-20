import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import Harness from "../../../../tests/fixtures/ui/ComboboxHarness.svelte";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import type { ComboboxOption } from "./combobox.ts";
import Example from "./Combobox.example.svelte";
import Combobox from "./Combobox.svelte";

useLocale("en");

const people: ComboboxOption[] = [
	{ value: "ada", label: "Ada Lovelace" },
	{ value: "alan", label: "Alan Turing" },
	{ value: "grace", label: "Grace Hopper" },
	{ value: "kurt", label: "Kurt Gödel", disabled: true },
];

const formValues = (form: HTMLFormElement, name: string) =>
	new FormData(form).getAll(name);

async function setup(props: Record<string, unknown> = {}) {
	const screen = await render(Harness, { options: people, ...props });
	const input = screen.getByRole("combobox", { name: /Person/ });
	const form = screen.getByTestId("form").element() as HTMLFormElement;
	const status = () => screen.getByRole("status").element().textContent;
	return { screen, input, form, status };
}

describe("Combobox", () => {
	it("renders the gallery accessibly, closed and open, in both themes", async () => {
		const screen = await render(Example);
		const chair = screen.getByRole("combobox", { name: "Chair" });
		await expect.element(chair).toHaveValue("Ada Lovelace");
		await expect
			.element(screen.getByRole("button", { name: "Remove Alan Turing" }))
			.toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await chair.click();
		await expect.element(chair).toHaveAttribute("aria-expanded", "true");
		await expect
			.element(screen.getByRole("option", { name: "Ada Lovelace" }))
			.toHaveAttribute("aria-selected", "true");
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("is wired to its field and opens below the input", async () => {
		const { screen, input } = await setup({ error: "Pick someone." });
		await expect.element(input).toHaveAttribute("aria-invalid", "true");
		await expect.element(input).toHaveAttribute("aria-required", "true");
		await expect.element(input).toHaveAccessibleDescription("Pick someone.");
		await input.click();
		const list = screen.getByRole("listbox", { name: /Person/ }).element();
		const inputBox = input.element().closest("div")!.getBoundingClientRect();
		const listBox = list.parentElement!.getBoundingClientRect();
		expect(listBox.top).toBeGreaterThanOrEqual(inputBox.bottom);
		expect(listBox.width).toBeGreaterThanOrEqual(inputBox.width - 1);
	});

	it("chooses with the arrow keys and Enter, skipping disabled options", async () => {
		const { screen, input, form, status } = await setup();
		await userEvent.click(input);
		await userEvent.keyboard("{Escape}");
		await expect.element(input).toHaveAttribute("aria-expanded", "false");
		await userEvent.keyboard("{ArrowUp}");
		await expect.element(input).toHaveAttribute("aria-expanded", "true");
		const active = () =>
			document.getElementById(
				input.element().getAttribute("aria-activedescendant") ?? "",
			)?.textContent;
		expect(active()).toContain("Grace Hopper");
		await userEvent.keyboard("{ArrowDown}");
		expect(active()).toContain("Ada Lovelace");
		expect(status()).toBe("4 results");
		await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
		expect(active()).toContain("Ada Lovelace");
		await userEvent.keyboard("{ArrowDown}{Enter}");
		await expect.element(input).toHaveValue("Alan Turing");
		await expect.element(input).toHaveAttribute("aria-expanded", "false");
		expect(formValues(form, "person")).toEqual(["alan"]);
		await expect
			.element(screen.getByTestId("chosen"))
			.toHaveTextContent("alan");
		await userEvent.keyboard("{Enter}");
		await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
		await expect.element(input).toHaveAttribute("aria-expanded", "true");
		expect(input.element().getAttribute("aria-activedescendant")).toBeNull();
		await userEvent.keyboard("{Escape}{Escape}");
		await expect.element(input).toHaveValue("");
		expect(formValues(form, "person")).toEqual([""]);
	});

	it("filters as one types and says when nothing matches", async () => {
		const { screen, input, status } = await setup();
		await userEvent.type(input, "gr");
		await expect.element(input).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByRole("option").elements()).toHaveLength(1);
		expect(status()).toBe("1 result");
		await userEvent.type(input, "x");
		expect(screen.getByRole("option").elements()).toHaveLength(0);
		await expect
			.element(screen.getByText("No results", { exact: true }).first())
			.toBeVisible();
		await userEvent.keyboard("{Escape}");
		await userEvent.type(input, "{Backspace}");
		await expect.element(input).toHaveAttribute("aria-expanded", "true");
	});

	it("is chosen with the mouse and keeps the focus in the input", async () => {
		const { screen, input } = await setup({ selected: people[0] });
		await input.click();
		expect(screen.getByRole("option").elements()).toHaveLength(4);
		await screen
			.getByRole("option", { name: "Kurt Gödel" })
			.click({ force: true });
		await expect.element(input).toHaveValue("Ada Lovelace");
		await screen.getByRole("option", { name: "Grace Hopper" }).click();
		await expect.element(input).toHaveValue("Grace Hopper");
		expect(document.activeElement).toBe(input.element());
	});

	it("restores or clears the text when the focus leaves", async () => {
		const { screen, input, form } = await setup({ selected: people[2] });
		await userEvent.type(input, "{Backspace}{Backspace}");
		await userEvent.keyboard("{Tab}");
		await expect.element(input).toHaveValue("Grace Hopper");
		await userEvent.clear(input);
		input.element().blur();
		await expect.element(input).toHaveValue("");
		expect(formValues(form, "person")).toEqual([""]);
		await expect.element(screen.getByTestId("chosen")).toHaveTextContent("");
	});

	it("chooses several options as removable chips", async () => {
		const { screen, input, form } = await setup({
			multiple: true,
			selected: [people[1]],
		});
		await expect
			.element(screen.getByRole("listbox", { includeHidden: true }))
			.toHaveAttribute("aria-multiselectable", "true");
		await userEvent.type(input, "ada");
		await userEvent.keyboard("{ArrowDown}{Enter}");
		await expect.element(input).toHaveValue("");
		await expect.element(input).toHaveAttribute("aria-expanded", "true");
		expect(formValues(form, "people")).toEqual(["alan", "ada"]);
		await userEvent.keyboard("{ArrowDown}{Enter}");
		expect(formValues(form, "people")).toEqual(["alan"]);
		await screen.getByRole("option", { name: "Grace Hopper" }).click();
		expect(formValues(form, "people")).toEqual(["alan", "grace"]);
		await screen.getByRole("button", { name: "Remove Alan Turing" }).click();
		expect(formValues(form, "people")).toEqual(["grace"]);
		expect(document.activeElement).toBe(input.element());
		await userEvent.keyboard("{Backspace}");
		expect(formValues(form, "people")).toEqual([]);
		await userEvent.keyboard("{Backspace}");
		await userEvent.type(input, "al");
		await userEvent.keyboard("{Tab}");
		await expect.element(input).toHaveValue("");
	});

	it("takes free text as a choice when allowed, and only as one", async () => {
		const { screen, input, form } = await setup({
			multiple: true,
			allowNew: true,
		});
		await userEvent.type(input, "Edsger Dijkstra");
		// The typed text is no option: the entry offers to add it, and Enter chooses it.
		await expect
			.element(screen.getByRole("option", { name: "Add “Edsger Dijkstra”" }))
			.toBeInTheDocument();
		await userEvent.keyboard("{Enter}");
		expect(formValues(form, "people")).toEqual(["Edsger Dijkstra"]);
		await expect.element(input).toHaveValue("");

		// A name that matches an option (ignoring case) is not offered as a new choice.
		await input.fill("ada lovelace");
		await expect
			.element(screen.getByRole("option", { name: "Add “ada lovelace”" }))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByRole("option", { name: "Ada Lovelace" }))
			.toBeInTheDocument();

		// Free text that is already chosen is not offered again.
		await input.fill("Edsger Dijkstra");
		await expect
			.element(screen.getByRole("option", { name: "Add “Edsger Dijkstra”" }))
			.not.toBeInTheDocument();
	});

	it("keeps to the listed options without free text", async () => {
		const { screen, input } = await setup({ multiple: true });
		await userEvent.type(input, "Nobody");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("No results");
		expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
	});

	it("loads its options with search, aborting outdated searches", async () => {
		const signals: AbortSignal[] = [];
		let fail = false;
		// The first search waits until the test has seen it loading, however long the click takes.
		let release = () => {};
		let held: Promise<void> | undefined = new Promise((resolve) => {
			release = resolve;
		});
		const search = vi.fn(async (query: string, signal: AbortSignal) => {
			signals.push(signal);
			await (held ?? new Promise((resolve) => setTimeout(resolve, 20)));
			if (fail) throw new Error("offline");
			return people.filter((p) => p.label.toLowerCase().includes(query));
		});
		const { screen, input, status } = await setup({
			options: undefined,
			search,
		});
		await input.click();
		await expect.poll(status).toBe("Loading…");
		held = undefined;
		release();
		await expect.poll(status).toBe("4 results");
		await userEvent.type(input, "ad");
		await expect.poll(status).toBe("1 result");
		expect(search).toHaveBeenLastCalledWith("ad", expect.any(AbortSignal));
		expect(signals.slice(0, -1).some((signal) => signal.aborted)).toBe(true);
		await userEvent.keyboard("{ArrowDown}{Enter}");
		await expect.element(input).toHaveValue("Ada Lovelace");
		fail = true;
		await userEvent.type(input, "x");
		await expect.poll(status).toBe("The options could not be loaded.");
		expect(screen.getByRole("option").elements()).toHaveLength(0);
	});

	it("ignores the answer of an aborted search", async () => {
		const pending: ((options: ComboboxOption[]) => void)[] = [];
		const rejects: ((error: Error) => void)[] = [];
		const search = (_query: string, signal: AbortSignal) =>
			new Promise<ComboboxOption[]>((resolve, reject) => {
				pending.push(resolve);
				rejects.push(reject);
				signal.addEventListener("abort", () => {});
			});
		const { screen, input, status } = await setup({
			options: undefined,
			search,
		});
		await input.click();
		await expect.poll(() => pending.length).toBe(1);
		await userEvent.type(input, "a");
		await expect.poll(() => pending.length).toBe(2);
		pending[0]!([people[3]!]);
		rejects[0]!(new Error("late"));
		pending[1]!([people[0]!]);
		await expect.poll(status).toBe("1 result");
		await expect
			.element(screen.getByRole("option", { name: "Ada Lovelace" }))
			.toBeInTheDocument();
		await userEvent.keyboard("{Escape}");
		await userEvent.type(input, "d");
		await expect.poll(() => pending.length).toBe(3);
		screen.unmount();
		rejects[2]!(new Error("gone"));
	});

	it("works outside a field, named by its own label", async () => {
		const screen = await render(Combobox, {
			"aria-label": "Tags",
			multiple: true,
			options: people,
		});
		const input = screen.getByRole("combobox", { name: "Tags" });
		expect(input.element().id).toMatch(/-input$/);
		await userEvent.click(input);
		await expect
			.element(screen.getByRole("listbox", { name: "Tags" }))
			.toBeVisible();
		await userEvent.keyboard("{Escape}{Escape}");
		await expect.element(input).toHaveAttribute("aria-expanded", "false");
		screen.unmount();
		const labelled = await render(Combobox, {
			"aria-labelledby": "outside",
			options: people,
		});
		expect(
			labelled
				.getByRole("listbox", { includeHidden: true })
				.element()
				.getAttribute("aria-labelledby"),
		).toBe("outside");
	});

	it("binds the gallery's choices and searches", async () => {
		const screen = await render(Example);
		await screen.getByRole("combobox", { name: "Chair" }).click();
		await screen.getByRole("option", { name: "Grace Hopper" }).click();
		await expect
			.element(screen.getByRole("combobox", { name: "Chair" }))
			.toHaveValue("Grace Hopper");
		await screen.getByRole("combobox", { name: "Present" }).click();
		await screen.getByRole("option", { name: "Ada Lovelace" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Remove Ada Lovelace" }))
			.toBeInTheDocument();
		await userEvent.keyboard("{Escape}");
		await userEvent.type(
			screen.getByRole("combobox", { name: "Assignee" }),
			"gr",
		);
		await expect
			.element(screen.getByRole("option", { name: "Grace Hopper" }).last())
			.toBeVisible();
	});

	it("does not open while disabled", async () => {
		const { input } = await setup({ disabled: true });
		await expect.element(input).toBeDisabled();
		input.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await expect.element(input).toHaveAttribute("aria-expanded", "false");
	});

	it("is compact with a mouse and 44 px with touch", async () => {
		const { screen, input } = await setup();
		await input.click();
		const frame = input.element().parentElement!;
		const option = screen.getByRole("option").first().element();
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			expect(frame.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
			expect(
				input.element().getBoundingClientRect().height,
			).toBeGreaterThanOrEqual(min);
			expect(option.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
		});
	});
});
