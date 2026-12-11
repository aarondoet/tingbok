import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../../tests/helpers/i18n.ts";
import WithConfirmations from "../../../../../../tests/helpers/WithConfirmations.svelte";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

const submitted = vi.hoisted(() => [] as string[]);
const issues = vi.hoisted(() => ({
	label: undefined as { message: string }[] | undefined,
}));

vi.mock("#lib/remote/history.remote.ts", () => {
	const field = (name: string) => ({
		as: (type: string, value?: string) => ({ type, name, value }),
		issues: () => (name === "label" ? issues.label : undefined),
	});
	const form = () => {
		const self = {
			fields: {
				protocolId: field("protocolId"),
				versionId: field("versionId"),
				label: field("label"),
			},
			enhance: (callback: (instance: unknown) => unknown) => ({
				method: "POST",
				action: "?/remote=history",
				onsubmit: (event: SubmitEvent) => {
					event.preventDefault();
					const element = event.currentTarget as HTMLFormElement;
					void callback({
						element,
						submit: () => {
							submitted.push(String(new FormData(element).get("versionId")));
							return Object.assign(Promise.resolve(true), {
								updates: () => {},
							});
						},
					});
				},
			}),
			for: () => self,
			preflight: () => self,
			method: "POST",
			action: "?/remote=history",
		};
		return self;
	};
	return { name: form(), restore: form() };
});

useLocale("en");

const at = Temporal.Instant.from("2026-12-11T10:00:00Z");
const ana = { id: "u1", name: "Ana" };
const versions = [
	{
		id: "v2",
		kind: "auto" as const,
		label: null,
		createdAt: at,
		createdBy: null,
		restoredFromId: "v1",
	},
	{
		id: "v1",
		kind: "named" as const,
		label: "Before the vote",
		createdAt: at,
		createdBy: ana,
		restoredFromId: null,
	},
];
const base = {
	protocolId: "p1",
	slug: "board-2026-12-24",
	typeName: "Board",
	date: "2026-12-24",
	canEdit: true,
	notice: undefined,
	versions,
	current: "current",
	shown: undefined,
	diff: undefined,
};
const span = (length: number, author: "user" | "system" | "unknown") => ({
	length,
	author,
	userId: author === "user" ? "u1" : null,
	at: author === "unknown" ? null : "2026-12-11T10:00:00Z",
});

describe("the history page", () => {
	it("lists the timeline with the forms for an editor, and axe finds nothing", async () => {
		const screen = await render(Page, { data: base } as never);
		await expect
			.element(
				screen.getByRole("heading", {
					level: 1,
					name: "History of Board, 2026-12-24",
				}),
			)
			.toBeVisible();
		await expect.element(screen.getByText("Before the vote")).toBeVisible();
		await expect
			.element(screen.getByText("Written by a restore"))
			.toBeVisible();
		expect(screen.container.textContent).toContain("by Ana");
		await expect
			.element(screen.getByRole("button", { name: "Save named version" }))
			.toBeVisible();
		// A reload of the same data re-evaluates every option without changing it.
		await screen.rerender({
			data: { ...base, versions: versions.map((version) => ({ ...version })) },
		} as never);
		await expect.element(screen.getByText("Before the vote")).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows an empty timeline and no forms to a reader who may not edit", async () => {
		const screen = await render(Page, {
			data: { ...base, canEdit: false, versions: [] },
		} as never);
		await expect
			.element(screen.getByText(/No version has been saved yet/))
			.toBeVisible();
		expect(
			screen.container.querySelector("button[type=submit]")?.textContent,
		).toBe("Compare");
	});

	it("starts the comparison on the newest version and the current text, and keeps a changed choice", async () => {
		const screen = await render(Page, { data: base } as never);
		const older = screen.getByLabelText("Older version");
		const newer = screen.getByLabelText("Newer version");
		await expect.element(older).toHaveValue("v2");
		await expect.element(newer).toHaveValue("current");
		await older.selectOptions("v1");
		await newer.selectOptions("v2");
		await expect.element(older).toHaveValue("v1");
		await expect.element(newer).toHaveValue("v2");
	});

	it("shows the problems of the name field", async () => {
		issues.label = [{ message: "Enter a name." }];
		const screen = await render(Page, { data: base } as never);
		issues.label = undefined;
		await expect.element(screen.getByText("Enter a name.")).toBeVisible();
	});

	it("offers no restore to a reader who may not edit, though versions exist", async () => {
		const screen = await render(Page, {
			data: { ...base, canEdit: false },
		} as never);
		await expect.element(screen.getByText("Before the vote")).toBeVisible();
		expect(screen.container.textContent).not.toContain("Restore");
	});

	it("shows an empty text without a legend", async () => {
		const shown = {
			ref: "current",
			markdown: "",
			spans: [],
			version: null,
			users: [],
		};
		const screen = await render(Page, { data: { ...base, shown } } as never);
		expect(screen.container.querySelector("ul[aria-label=Authors]")).toBeNull();
	});

	it("says what happened after a save or a restore", async () => {
		for (const [notice, text] of [
			["named", "The named version was saved."],
			["restored", "The version was restored."],
			["unchanged", "The text already equals this version."],
		] as const) {
			const screen = await render(Page, { data: { ...base, notice } } as never);
			await expect.element(screen.getByText(text)).toBeVisible();
			await screen.unmount();
		}
	});

	it("shows a version and the current text with their authors in a legend", async () => {
		const shown = {
			ref: "v1",
			markdown: "abcdef",
			spans: [span(2, "user"), span(2, "system"), span(2, "unknown")],
			version: versions[1],
			users: [ana],
		};
		const screen = await render(Page, { data: { ...base, shown } } as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 2, name: "Before the vote" }),
			)
			.toBeVisible();
		for (const name of ["Ana", "The system", "Unknown author"]) {
			expect(
				screen.container.querySelector("ul[aria-label=Authors]")?.textContent,
			).toContain(name);
		}
		await screen.rerender({ data: { ...base, shown: { ...shown } } } as never);
		await expectNoAxeViolationsInBothThemes(screen.container);
		await screen.unmount();
		const current = await render(Page, {
			data: { ...base, shown: { ...shown, version: null, users: [] } },
		} as never);
		await expect
			.element(current.getByRole("heading", { level: 2, name: "Current text" }))
			.toBeVisible();
		expect(current.container.textContent).toContain("A deleted user");
	});

	it("shows a version without a label by its kind and time", async () => {
		const shown = {
			ref: "v2",
			markdown: "x",
			spans: null,
			version: versions[0],
			users: [],
		};
		const screen = await render(Page, { data: { ...base, shown } } as never);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: /^Automatic, / }))
			.toBeVisible();
	});

	it("shows a diff with insertions and deletions, or says the versions are the same", async () => {
		const segment = (change: "same" | "added" | "removed", text: string) => ({
			change,
			text,
			author: { kind: "user" as const, userId: "u1" },
			at: "2026-12-11T10:00:00Z",
		});
		const diff = {
			from: versions[1],
			to: null,
			fromRef: "v1",
			toRef: "current",
			users: [ana],
			segments: [
				segment("same", "a\n"),
				segment("removed", "b\n"),
				segment("added", "c\n"),
			],
		};
		const screen = await render(Page, { data: { ...base, diff } } as never);
		expect(screen.container.querySelector("ins")?.textContent).toBe("c\n");
		expect(screen.container.querySelector("del")?.textContent).toBe("b\n");
		await expectNoAxeViolationsInBothThemes(screen.container);
		await screen.unmount();
		const same = await render(Page, {
			data: { ...base, diff: { ...diff, segments: [segment("same", "a\n")] } },
		} as never);
		await expect
			.element(same.getByText("The two versions have the same text."))
			.toBeVisible();
	});

	it("asks before restoring, naming the consequence, and submits only after the confirmation", async () => {
		submitted.length = 0;
		await render(WithConfirmations, {
			props: { component: Page, data: base },
		} as never);
		await page.getByRole("button", { name: "Restore" }).first().click();
		const dialog = page.getByRole("dialog", { name: "Restore this version?" });
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByRole("button", { name: "Cancel" }))
			.toHaveFocus();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		expect(submitted).toEqual([]);
		await page.getByRole("button", { name: "Restore" }).first().click();
		await page.getByRole("button", { name: "Restore version" }).click();
		await vi.waitFor(() => expect(submitted).toEqual(["v2"]));
	});
});
