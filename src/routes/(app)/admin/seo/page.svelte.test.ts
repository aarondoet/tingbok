import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

const removed = vi.hoisted(() => ({ count: 0 }));

// The remote forms as the page calls them: their fields spread onto the inputs.
vi.mock("#lib/remote/seo.remote.ts", () => {
	const field = (name: string) => ({
		as: (type: string, value?: string) => ({ type, name, value }),
		issues: () => (name === "siteName" ? [{ message: "Name needed" }] : []),
	});
	const remove = () => ({
		pending: 0,
		fields: { part: field("part"), allIssues: () => [] },
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () => {
						removed.count += 1;
						return Object.assign(Promise.resolve(true), { updates: () => {} });
					},
				});
			},
		}),
		preflight(this: unknown) {
			return this;
		},
	});
	return {
		saveSeo: Object.assign(
			{ method: "POST", action: "?/remote=saveSeo" },
			{
				fields: {
					siteName: field("siteName"),
					descriptionEn: field("descriptionEn"),
					descriptionDe: field("descriptionDe"),
					imageAltEn: field("imageAltEn"),
					imageAltDe: field("imageAltDe"),
				},
			},
		),
		removeImage: { for: remove },
	};
});

useLocale("en");

const data = {
	siteName: "Club",
	descriptionEn: "English",
	descriptionDe: "Deutsch",
	imageAltEn: "A logo",
	imageAltDe: "",
	image: null,
	favicon: null,
	instanceNoindex: false,
	robots: "User-agent: *\nDisallow: /",
	saved: false,
	refusal: null,
};

it("shows the settings, the defaults and the robots preview", async () => {
	const screen = await render(Page, { data } as never);
	await expect
		.element(
			screen.getByRole("heading", {
				level: 1,
				name: "Search engines and sharing",
			}),
		)
		.toBeVisible();
	await expect.element(screen.getByText("Name needed")).toBeVisible();
	await expect.element(screen.getByText(/Disallow: \//)).toBeVisible();
	await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
	await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("shows the current image and favicon with a remove button each, the saved note and the instance default", async () => {
	const screen = await render(Page, {
		data: {
			...data,
			saved: true,
			instanceNoindex: true,
			image: { width: 1200, height: 630, url: "/og-image/a.png" },
			favicon: { url: "/icons/a-32.png" },
		},
	} as never);
	await expect.element(screen.getByRole("status")).toBeVisible();
	expect(
		screen.getByRole("button", { name: "Remove" }).elements(),
	).toHaveLength(2);
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("explains a refused file", async () => {
	const screen = await render(Page, {
		data: { ...data, refusal: "too-small" },
	} as never);
	await expect.element(screen.getByRole("alert")).toBeVisible();
});

it("asks before removing an image and removes it once confirmed", async () => {
	const screen = await render(WithConfirmations, {
		component: Page,
		data: {
			...data,
			image: { width: 1200, height: 630, url: "/og-image/a.png" },
		},
	});
	const dialog = screen.getByRole("dialog", { name: "Remove this image?" });
	await screen.getByRole("button", { name: "Remove" }).click();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(removed.count).toBe(0);
	await screen.getByRole("button", { name: "Remove" }).click();
	await dialog.getByRole("button", { name: "Remove image" }).click();
	await expect.poll(() => removed.count).toBe(1);
});
