import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

vi.mock("#lib/remote/meeting-types.remote.ts", () => {
	// A remote form as the page uses it: `fields` and the methods are not enumerable, so the page's
	// spread onto the <form> carries only the attributes.
	const remoteForm = (name: string) => {
		const fields = new Proxy(
			{},
			{
				get: (_target, field: string) => ({
					as: (type: string, value?: unknown, checked?: boolean) => ({
						type,
						name: field,
						value: value ?? "",
						checked,
					}),
					issues: () => undefined,
				}),
			},
		);
		const form = {
			method: "POST",
			action: `?/remote=${name}`,
			result: undefined,
			onsubmit: () => {},
		};
		Object.defineProperties(form, {
			fields: { value: fields },
			preflight: { value: () => form },
			enhance: {
				value: () => ({
					method: "POST",
					action: `?/remote=${name}`,
					onsubmit: () => {},
				}),
			},
		});
		return form;
	};
	return {
		saveSettings: remoteForm("saveSettings"),
		saveAccessLists: remoteForm("saveAccessLists"),
		remove: remoteForm("remove"),
	};
});

vi.mock("#lib/remote/meeting-types.schema.ts", () => ({
	MeetingTypeRef: {},
}));

useLocale("en");

const id = "5c7e4d2a-0000-4000-8000-000000000002";

/** The page's server data for a type with the given access lists. */
function dataOf(overrides: Record<string, unknown> = {}) {
	return {
		id,
		name: "Private board",
		shortName: "Pb",
		settings: {
			name: "Private board",
			shortName: "Pb",
			anonymousRead: true,
			indexing: "inherit",
			defaultStartTime: "19:30",
			defaultDuration: "90",
			agendaStart: [{ title: "Welcome", content: "" }],
			agendaEnd: [],
			fields: [
				{
					key: "room",
					kind: "text",
					required: true,
					label: { en: "Room" },
					options: [],
				},
			],
		},
		recurrence: {
			enabled: false,
			notEditable: false,
			form: {
				freq: "WEEKLY",
				interval: "1",
				weekdays: ["MO"],
				ordinal: "1",
				weekday: "MO",
				date: "2026-12-10",
				time: "19:00",
				end: "never",
				until: "",
				count: "",
			},
		},
		today: Temporal.PlainDate.from("2026-12-10"),
		admin: true,
		hasProtocols: false,
		access: {
			public: ["chair"],
			internal: [],
			editorial: [],
			manage: ["chair"],
		},
		groups: [
			{ name: "chair", seen: true },
			{ name: "ghost", seen: false },
		],
		languages: [{ tag: "en", label: "English" }],
		instanceIndexing: "index",
		...overrides,
	};
}

describe("the meeting type settings page", () => {
	it("shows the type's name, its short name and its settings as they are stored", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Private board" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("textbox", { name: "Name (required)" }))
			.toHaveValue("Private board");
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Read without signing in" }),
			)
			.toBeChecked();
		await expect
			.element(screen.getByRole("radio", { name: "Like the instance" }))
			.toBeChecked();
		expect(
			screen.container.querySelector("[name='agendaStart[0].title']"),
		).toHaveProperty("value", "Welcome");
		expect(
			screen.container.querySelector("[name='fields[0].key']"),
		).toHaveProperty("value", "room");
		expect(
			screen.container.querySelector("[name='defaultDuration']"),
		).toHaveProperty("value", "90");
	});

	it("says what 'like the instance' means on this instance", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		expect(screen.container.textContent).toContain(
			"“Like the instance” currently means: Allow indexing.",
		);
	});

	it("keeps the repeat's builder hidden until the type repeats", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		const repeats = screen.getByRole("checkbox", {
			name: "This meeting type repeats",
		});
		await expect.element(repeats).not.toBeChecked();
		expect(
			screen.container.querySelector("[name='recurrence.enabled']"),
		).not.toBeNull();
	});

	it("shows the access lists and warns about groups that no sign-in has sent yet", async () => {
		const screen = await render(Page, {
			data: dataOf({
				access: {
					public: ["chair"],
					internal: ["ghost"],
					editorial: [],
					manage: ["chair"],
				},
			}),
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Access" }))
			.toBeVisible();
		expect(screen.container.textContent).toContain(
			"No sign-in has sent these groups yet: ghost.",
		);
		expect(
			screen.container.querySelector("input[name='access.public[]']"),
		).not.toBeNull();
	});

	it("offers deleting a type without protocols", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Delete" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Delete meeting type" }))
			.toBeVisible();
	});

	it("explains why a type with protocols cannot be deleted", async () => {
		const screen = await render(Page, {
			data: dataOf({ hasProtocols: true }),
		} as never);
		expect(screen.container.textContent).toContain(
			"This meeting type has protocols, so it cannot be deleted.",
		);
		await expect
			.element(screen.getByRole("button", { name: "Delete meeting type" }))
			.not.toBeInTheDocument();
	});

	it("hides the access lists and deletion from a manager who is not an administrator", async () => {
		const screen = await render(Page, {
			data: dataOf({ admin: false, groups: [] }),
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Private board" }))
			.toBeVisible();
		expect(
			screen.container.querySelector("input[name='access.public[]']"),
		).toBeNull();
		expect(screen.container.textContent).not.toContain("Delete meeting type");
	});

	it("is accessible in both themes", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
