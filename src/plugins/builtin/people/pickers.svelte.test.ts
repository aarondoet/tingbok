import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import GroupPicker from "./GroupPicker.svelte";
import GroupSettingWidget from "./GroupSettingWidget.svelte";
import PersonChip from "./PersonChip.svelte";
import PersonPicker from "./PersonPicker.svelte";
import SearchHandleField from "./SearchHandleField.svelte";
import HandleField from "../search/HandleField.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

async function show(target: never, props: Record<string, unknown> = {}) {
	const fake = createPeopleFake();
	const screen = await render(Provide, {
		props: {
			runtime: new ClientRuntime([], fake.call as never),
			scope: "builtin:people",
			target,
			props,
		},
	});
	return { fake, screen };
}

describe("PersonPicker", () => {
	it("chooses one person by typing and offers no archived person", async () => {
		const { fake, screen } = await show(PersonPicker as never, {
			selected: [],
			id: "pick",
			"aria-label": "Person",
		});
		fake.people[1]!.handle = "gerda";
		fake.people[1]!.archived = true;
		const box = screen.getByRole("combobox");
		await box.fill("g");
		await expect
			.element(screen.getByRole("option", { name: /Gerda/ }))
			.not.toBeInTheDocument();
		await box.fill("jane");
		await screen.getByRole("option", { name: "Jane Doe (@jane)" }).click();
		await expect.element(box).toHaveValue("Jane Doe (@jane)");
		await expectNoAxeViolations(screen.container);
	});

	it("chooses several people and groups, and sends the kinds it was given", async () => {
		const { fake, screen } = await show(PersonPicker as never, {
			"aria-label": "People",
			multiple: true,
			includeGroups: true,
			kinds: ["member"],
		});
		const box = screen.getByRole("combobox");
		await box.fill("exec");
		await screen
			.getByRole("option", { name: "Executive (@executive)" })
			.click();
		await box.fill("jane");
		await screen.getByRole("option", { name: "Jane Doe (@jane)" }).click();
		await expect
			.element(screen.getByRole("button", { name: /Executive/ }))
			.toBeVisible();
		expect(fake.named("pickPeople").at(-1)!.input).toMatchObject({
			includeGroups: true,
			kinds: ["member"],
		});
	});

	it("offers only the people of the group it was given", async () => {
		const { fake, screen } = await show(PersonPicker as never, {
			"aria-label": "Person",
			groupId: "g-1",
		});
		await screen.getByRole("combobox").fill("jane");
		await expect
			.element(screen.getByRole("option", { name: "Jane Doe (@jane)" }))
			.toBeVisible();
		expect(fake.named("pickPeople").at(-1)!.input).toMatchObject({
			groupId: "g-1",
		});
	});

	it("labels a person without a handle by the name alone", async () => {
		const { fake, screen } = await show(PersonPicker as never);
		fake.people[1]!.handle = undefined;
		await screen.getByRole("combobox").fill("jane");
		await expect
			.element(screen.getByRole("option", { name: "Jane Doe (@jane)" }))
			.toBeVisible();
	});
});

describe("GroupPicker", () => {
	it("chooses a group by name or handle", async () => {
		const { screen } = await show(GroupPicker as never, {
			"aria-label": "Group",
		});
		const box = screen.getByRole("combobox");
		await box.fill("board");
		await expect.element(screen.getByRole("option")).not.toBeInTheDocument();
		await box.fill("exec");
		await screen.getByRole("option", { name: "Executive" }).click();
		await expect.element(box).toHaveValue("Executive");
		await box.fill("");
		await expect
			.element(screen.getByRole("option", { name: "Executive" }))
			.toBeVisible();
	});
});

describe("GroupPicker by handle", () => {
	it("finds a group by a handle that its name does not contain", async () => {
		const { fake, screen } = await show(GroupPicker as never, {
			"aria-label": "Group",
		});
		fake.groups.push({
			groupId: "g-2",
			handle: "vorstand",
			displayName: "Board",
			description: "",
			archived: false,
			reminders: true,
			members: [],
		});
		await screen.getByRole("combobox").fill("vorst");
		await expect
			.element(screen.getByRole("option", { name: "Board" }))
			.toBeVisible();
	});
});

describe("PersonChip", () => {
	it("shows the badges other plugins add", async () => {
		const screen = await render(PersonChip, {
			props: {
				person: {
					displayName: "Jane",
					kind: "member",
					archived: false,
					forgotten: false,
				},
				badges: [{ label: "First aider" }, { label: "Desk", text: "12" }],
			},
		});
		await expect
			.element(screen.getByText("First aider", { exact: true }))
			.toBeVisible();
		await expect.element(screen.getByText("Desk: 12")).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("shows the kind, and the archived and forgotten states, in both pointer modes", async () => {
		await forEachPointer(async () => {
			const member = await render(PersonChip, {
				props: {
					person: {
						displayName: "Jane",
						kind: "member",
						archived: false,
						forgotten: false,
					},
				},
			});
			await expect.element(member.getByText("Jane")).toBeVisible();
			await expect.element(member.getByText("Member")).toBeVisible();
			member.unmount();
			const archived = await render(PersonChip, {
				props: {
					person: {
						displayName: "Gerda",
						kind: "guest",
						archived: true,
						forgotten: false,
					},
				},
			});
			await expect.element(archived.getByText("Archived")).toBeVisible();
			await expectNoAxeViolations(archived.container);
			archived.unmount();
			const forgotten = await render(PersonChip, {
				props: {
					person: {
						displayName: "P-3",
						kind: "contact",
						archived: true,
						forgotten: true,
					},
				},
			});
			await expect
				.element(forgotten.getByText("Forgotten person"))
				.toBeVisible();
			await expect
				.element(forgotten.getByText("Forgotten", { exact: true }))
				.toBeVisible();
			await expect
				.element(forgotten.getByText("Archived"))
				.not.toBeInTheDocument();
			await expect.element(forgotten.getByText("Contact")).toBeVisible();
			forgotten.unmount();
		});
	});
});

describe("GroupSettingWidget", () => {
	it("shows the stored group by name and reports a new choice, or none", async () => {
		const onchange = vi.fn();
		const { fake, screen } = await show(GroupSettingWidget as never, {
			value: "g-1",
			label: "Owners",
			hint: "Who owns it",
			onchange,
		});
		const box = screen.getByRole("combobox", { name: /Owners/ });
		await expect.element(box).toHaveValue("Executive");
		expect(onchange).not.toHaveBeenCalled();
		fake.groups.push({
			groupId: "g-2",
			handle: "vorstand",
			displayName: "Board",
			description: "",
			archived: false,
			reminders: true,
			members: [],
		});
		await box.fill("boa");
		await screen.getByRole("option", { name: "Board" }).click();
		await expect.poll(() => onchange.mock.calls.at(-1)?.[0]).toBe("g-2");
	});

	it("starts empty when no group is stored or the stored one is gone", async () => {
		const onchange = vi.fn();
		const { screen } = await show(GroupSettingWidget as never, {
			value: "g-gone",
			label: "Owners",
			onchange,
		});
		await expect
			.element(screen.getByRole("combobox", { name: /Owners/ }))
			.toHaveValue("");
		const blank = await show(GroupSettingWidget as never, {
			value: "",
			label: "Blank",
			onchange,
		});
		await expect
			.element(blank.screen.getByRole("combobox", { name: /Blank/ }))
			.toHaveValue("");
	});
});

describe("SearchHandleField", () => {
	const sent = (screen: { container: Element }) =>
		[
			...screen.container.querySelectorAll<HTMLInputElement>(
				'input[name="facet.assignees"]',
			),
		].map((input) => input.value);
	const field = (value: string) => ({
		name: "facet.assignees",
		value,
		Original: HandleField,
	});

	it("shows the people and groups behind the handles, and sends the chosen handles", async () => {
		const { fake, screen } = await show(
			SearchHandleField as never,
			field("@Jane, gone"),
		);
		await expect
			.element(screen.getByRole("button", { name: /Jane Doe/ }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /@gone/ }))
			.toBeVisible();
		await screen.getByRole("combobox").fill("exec");
		await screen
			.getByRole("option", { name: "Executive (@executive)" })
			.click();
		expect(sent(screen)).toEqual(["jane", "gone", "executive"]);
		expect(fake.named("pickPeople").at(-1)!.input).toMatchObject({
			includeGroups: true,
			includeArchived: true,
		});
	});

	it("shows an empty picker without handles, and only the answer for its latest handles", async () => {
		const answers: ((value: unknown) => void)[] = [];
		const call = vi.fn(() => new Promise((resolve) => answers.push(resolve)));
		const nobody = { people: [], groups: [] };
		const screen = await render(Provide, {
			props: {
				runtime: new ClientRuntime([], call as never),
				scope: "builtin:people",
				target: SearchHandleField as never,
				props: field("jane"),
			},
		});
		await vi.waitFor(() => expect(answers).toHaveLength(1));
		await screen.rerender({ props: { props: field("") } } as never);
		await vi.waitFor(() => expect(answers).toHaveLength(2));
		answers[1]!(nobody);
		await expect.element(screen.getByRole("combobox")).toBeVisible();
		answers[0]!(nobody);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(sent(screen)).toEqual([]);
	});

	it("leaves the text field to a reader who may not look people up", async () => {
		const call = vi.fn(async () => {
			throw new Error("forbidden");
		});
		const screen = await render(Provide, {
			props: {
				runtime: new ClientRuntime([], call as never),
				scope: "builtin:people",
				target: SearchHandleField as never,
				props: field("jane"),
			},
		});
		await vi.waitFor(() => expect(call).toHaveBeenCalled());
		await expect.element(screen.getByRole("textbox")).toHaveValue("jane");
		expect(screen.getByRole("combobox").query()).toBeNull();
	});
});
