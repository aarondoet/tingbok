import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import WithConfirmations from "../../../tests/helpers/WithConfirmations.svelte";
import AttachmentsPanel from "./AttachmentsPanel.svelte";

const submitted = vi.hoisted(() => [] as string[]);

// The remote form as the panel calls it: one keyed form per attachment whose submit is recorded.
vi.mock("#lib/remote/attachments.remote.ts", () => ({
	remove: {
		for: () => ({
			pending: 0,
			fields: {
				allIssues: () => [],
				protocolId: {
					as: (type: string, value: string) => ({
						type,
						name: "protocolId",
						value,
					}),
				},
				attachmentId: {
					as: (type: string, value: string) => ({
						type,
						name: "attachmentId",
						value,
					}),
				},
			},
			enhance: (callback: (instance: unknown) => unknown) => ({
				method: "POST",
				action: "?/remote=remove",
				onsubmit: (event: SubmitEvent) => {
					event.preventDefault();
					const form = event.currentTarget as HTMLFormElement;
					void callback({
						element: form,
						submit: () => {
							submitted.push(String(new FormData(form).get("attachmentId")));
							return Object.assign(Promise.resolve(true), {
								updates: () => {},
							});
						},
					});
				},
			}),
			preflight(this: unknown) {
				return this;
			},
		}),
	},
}));

useLocale("en");

const attachments = [
	{
		id: "a1",
		name: "plan.png",
		access: "public" as const,
		mime: "image/png",
		size: 1234,
	},
	{
		id: "a2",
		name: "my notes.txt",
		access: "internal" as const,
		mime: "text/plain",
		size: 5,
	},
];
const base = {
	slug: "board-2026-12-24",
	protocolId: "5c7e4d2a-0000-4000-8000-000000000042",
	attachments,
	canUpload: false,
};

describe("the attachments panel", () => {
	it("says there are no attachments", async () => {
		const screen = await render(AttachmentsPanel, { ...base, attachments: [] });
		await expect
			.element(screen.getByText("This protocol has no attachments."))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("lists each attachment as a plain download link with its access, type and size", async () => {
		const screen = await render(AttachmentsPanel, base);
		await expect
			.element(screen.getByRole("link", { name: "plan.png" }))
			.toHaveAttribute(
				"href",
				"/protocols/board-2026-12-24/attachments/plan.png",
			);
		await expect
			.element(screen.getByRole("link", { name: "my notes.txt" }))
			.toHaveAttribute(
				"href",
				"/protocols/board-2026-12-24/attachments/my%20notes.txt",
			);
		await expect.element(screen.getByText("Internal")).toBeVisible();
		await expect.element(screen.getByText("Public")).toBeVisible();
		// No way to change anything without the permission.
		expect(screen.container.querySelector("form")).toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("offers an upload form that posts to the protocol's route", async () => {
		const screen = await render(AttachmentsPanel, { ...base, canUpload: true });
		const form = screen.container.querySelector<HTMLFormElement>(
			'form[enctype="multipart/form-data"]',
		)!;
		expect(form.getAttribute("action")).toBe(
			"/protocols/board-2026-12-24/attachments",
		);
		expect(form.method).toBe("post");
		await expect
			.element(screen.getByRole("button", { name: "Upload attachment" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("asks before removing an attachment, and removes it once confirmed", async () => {
		const screen = await render(WithConfirmations, {
			component: AttachmentsPanel,
			...base,
			canUpload: true,
		});
		const button = screen.getByRole("button", {
			name: "Remove attachment plan.png",
		});
		const dialog = screen.getByRole("dialog", {
			name: "Remove the attachment “plan.png”?",
		});
		submitted.length = 0;
		await button.click();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(submitted).toEqual([]);
		await button.click();
		await dialog.getByRole("button", { name: "Remove attachment" }).click();
		await expect.poll(() => submitted).toEqual(["a1"]);
	});
});
