import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../../tests/helpers/i18n.ts";
import WithConfirmations from "../../../../../../tests/helpers/WithConfirmations.svelte";
import { preview } from "#lib/remote/templates.remote.ts";
import Page from "./+page.svelte";

const state = vi.hoisted(() => ({
	submitted: {} as Record<string, number>,
	issues: {} as Record<string, { message: string }[]>,
}));

vi.mock("#lib/remote/templates.schema.ts", () => ({
	TemplateRef: {},
	RemoveTemplateAsset: {},
}));

vi.mock("#lib/remote/templates.remote.ts", () => {
	const remoteForm = (name: string) => {
		const fields = new Proxy(
			{},
			{
				get: (_target, field: string) => ({
					as: (type: string, value?: unknown) => ({
						type,
						name: field,
						value: value ?? "",
					}),
					issues: () => state.issues[field],
				}),
			},
		);
		const form = { method: "POST", action: `?/remote=${name}` };
		Object.defineProperties(form, {
			fields: { value: fields },
			preflight: { value: () => form },
			enhance: {
				value: (callback: (instance: unknown) => unknown) => ({
					method: "POST",
					action: `?/remote=${name}`,
					onsubmit: (event: SubmitEvent) => {
						event.preventDefault();
						void callback({
							element: event.currentTarget,
							submit: () => {
								state.submitted[name] = (state.submitted[name] ?? 0) + 1;
								return Object.assign(Promise.resolve(true), {
									updates: () => {},
								});
							},
						});
					},
				}),
			},
		});
		return form;
	};
	return {
		save: remoteForm("save"),
		reset: remoteForm("reset"),
		remove: remoteForm("remove"),
		removeAssetForm: remoteForm("removeAssetForm"),
		preview: vi.fn(),
	};
});

useLocale("en");

beforeEach(() => {
	vi.mocked(preview).mockReset();
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
});

afterEach(() => {
	state.submitted = {};
	state.issues = {};
});

const data = {
	id: "t-1",
	name: "Letterhead",
	version: 7,
	versions: 3,
	texts: {
		html: "<p>{{ protocol.title }}</p>",
		css: "p { color: red }",
		header: "HEAD",
		footer: "FOOT",
	},
	assets: [{ name: "logo", mime: "image/png", size: 68 }],
	saved: false,
	reset: false,
};

const frameOf = (container: Element) =>
	container.querySelector<HTMLIFrameElement>("iframe")!;

it("shows the texts, the assets and the version, and previews the sample", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "<p>SAMPLE</p>" });
	const screen = await render(Page, { data } as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Letterhead" }))
		.toBeVisible();
	await expect
		.element(screen.getByText("Version 7 is current; 3 versions are saved."))
		.toBeVisible();
	await expect
		.element(screen.getByRole("textbox", { name: /Page \(Liquid/ }))
		.toHaveValue(data.texts.html);
	await expect.element(screen.getByText("{{ assets.logo }}")).toBeVisible();
	await expect
		.poll(() => frameOf(screen.container).getAttribute("srcdoc"))
		.toBe("<p>SAMPLE</p>");
	expect(frameOf(screen.container).getAttribute("sandbox")).toBe("");
	expect(preview).toHaveBeenCalledWith({ id: "t-1", ...data.texts });
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("updates the preview as the text changes, and shows a template error", async () => {
	vi.mocked(preview).mockResolvedValueOnce({ ok: true, html: "first" });
	const screen = await render(Page, { data } as never);
	await expect
		.poll(() => frameOf(screen.container).getAttribute("srcdoc"))
		.toBe("first");
	vi.mocked(preview).mockResolvedValueOnce({
		ok: false,
		part: "html",
		message: "unexpected end",
	});
	await screen.getByRole("textbox", { name: /^Footer/ }).fill("NEW FOOT");
	await expect
		.element(screen.getByRole("alert"))
		.toHaveTextContent("unexpected end");
	expect(preview).toHaveBeenLastCalledWith({
		id: "t-1",
		...data.texts,
		footer: "NEW FOOT",
	});
	// The last good preview stays visible.
	expect(frameOf(screen.container).getAttribute("srcdoc")).toBe("first");
});

it("says the preview failed when the call fails", async () => {
	vi.mocked(preview).mockRejectedValue(new Error("offline"));
	const screen = await render(Page, { data } as never);
	await expect
		.element(screen.getByRole("alert"))
		.toHaveTextContent("The preview could not be created.");
});

it("reports a saved and a reset template, and the problems of a field", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
	state.issues = { header: [{ message: "The template has an error: x" }] };
	const screen = await render(Page, {
		data: { ...data, saved: true, reset: true },
	} as never);
	await expect
		.element(screen.getByText(/saved as a new version/))
		.toBeVisible();
	await expect.element(screen.getByText(/reset to the built-in/)).toBeVisible();
	await expect
		.element(screen.getByText("The template has an error: x"))
		.toBeVisible();
});

it("shows an empty asset list and the variable reference", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
	const screen = await render(Page, { data: { ...data, assets: [] } } as never);
	await expect
		.element(screen.getByText("The template has no assets."))
		.toBeVisible();
	await screen.getByText("Show the variables a template can use").click();
	await expect.element(screen.getByText("generated_at")).toBeVisible();
});

it("asks before resetting and before deleting", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
	const screen = await render(WithConfirmations, {
		component: Page,
		data,
	} as never);
	await screen.getByRole("button", { name: "Reset to default" }).click();
	const dialog = screen.getByRole("dialog");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(state.submitted.reset).toBeUndefined();
	await screen.getByRole("button", { name: "Reset to default" }).click();
	await screen
		.getByRole("dialog")
		.getByRole("button", { name: "Reset template" })
		.click();
	expect(state.submitted.reset).toBe(1);

	await screen.getByRole("button", { name: "Delete template" }).click();
	const again = screen.getByRole("dialog");
	await again.getByRole("textbox").fill("Letterhead");
	await again.getByRole("button", { name: "Delete template" }).click();
	expect(state.submitted.remove).toBe(1);
	await userEvent.keyboard("{Escape}");
});

it("keeps the typed text of every part for the preview", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
	const screen = await render(Page, { data } as never);
	await screen.getByRole("textbox", { name: /^Page \(Liquid/ }).fill("P");
	await screen.getByRole("textbox", { name: /^Style sheet/ }).fill("C");
	await screen.getByRole("textbox", { name: /^Header/ }).fill("H");
	await screen.getByRole("textbox", { name: /^Footer/ }).fill("F");
	await expect
		.poll(() => vi.mocked(preview).mock.lastCall?.[0])
		.toEqual({ id: "t-1", html: "P", css: "C", header: "H", footer: "F" });
});

it("keeps the template when the deletion is cancelled", async () => {
	vi.mocked(preview).mockResolvedValue({ ok: true, html: "" });
	const screen = await render(WithConfirmations, {
		component: Page,
		data,
	} as never);
	await screen.getByRole("button", { name: "Delete template" }).click();
	const dialog = screen.getByRole("dialog");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(state.submitted.remove).toBeUndefined();
});
