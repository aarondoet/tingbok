import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import AttachmentPicker from "./AttachmentPicker.svelte";

useLocale("en");

const attachments = [
	{ name: "plan.png", access: "internal" as const, mime: "image/png" },
	{ name: "photo.jpg", access: "public" as const, mime: "image/jpeg" },
	{ name: "minutes.pdf", access: "public" as const, mime: "application/pdf" },
];

function props(extra: Record<string, unknown> = {}) {
	return {
		attachments,
		onPick: vi.fn(),
		onclose: vi.fn(),
		...extra,
	};
}

describe("the attachment picker", () => {
	it("lists the images that can be embedded, with who may download them, and no other attachment", async () => {
		const screen = await render(AttachmentPicker, props());
		await expect
			.element(screen.getByRole("button", { name: "plan.png" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "photo.jpg" }))
			.toBeVisible();
		expect(screen.container.textContent).toContain("Internal");
		expect(screen.container.textContent).toContain("Public");
		expect(screen.container.textContent).not.toContain("minutes.pdf");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("hands the chosen image to the editor", async () => {
		const onPick = vi.fn();
		const screen = await render(AttachmentPicker, props({ onPick }));
		await userEvent.click(screen.getByRole("button", { name: "photo.jpg" }));
		expect(onPick).toHaveBeenCalledWith(["photo.jpg"]);
	});

	it("says so when the protocol has no image, and offers only an upload", async () => {
		const screen = await render(
			AttachmentPicker,
			props({
				attachments: [
					{ name: "minutes.pdf", access: "public", mime: "application/pdf" },
				],
				onUpload: vi.fn(),
			}),
		);
		await expect
			.element(screen.getByText(/This protocol has no images yet/))
			.toBeVisible();
		await expect
			.element(screen.getByLabelText("Upload an image"))
			.toBeVisible();
	});

	it("stores an uploaded image and hands it to the editor", async () => {
		const onUpload = vi.fn(async () => [{ name: "new.png" }]);
		const onPick = vi.fn();
		const screen = await render(AttachmentPicker, props({ onUpload, onPick }));
		const input =
			screen.container.querySelector<HTMLInputElement>('input[type="file"]');
		if (input === null) throw new Error("no file input");
		await userEvent.upload(
			input,
			new File(["png"], "new.png", { type: "image/png" }),
		);
		await vi.waitFor(() => expect(onPick).toHaveBeenCalledWith(["new.png"]));
		expect(onUpload).toHaveBeenCalledTimes(1);
	});

	it("does nothing when the upload stores no image", async () => {
		const onUpload = vi.fn(async () => []);
		const onPick = vi.fn();
		const screen = await render(AttachmentPicker, props({ onUpload, onPick }));
		const input =
			screen.container.querySelector<HTMLInputElement>('input[type="file"]');
		if (input === null) throw new Error("no file input");
		await userEvent.upload(
			input,
			new File(["x"], "bad.png", { type: "image/png" }),
		);
		await vi.waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
		expect(onPick).not.toHaveBeenCalled();
	});

	it("offers no upload without the permission", async () => {
		const screen = await render(AttachmentPicker, props());
		expect(screen.container.querySelector('input[type="file"]')).toBeNull();
	});
});
