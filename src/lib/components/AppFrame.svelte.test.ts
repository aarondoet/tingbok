import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import AppFrame from "./AppFrame.svelte";

// Svelte's client build sets the title as `document.title = <expression> ?? ""`. A test below
// takes that fallback by making the title helper return nothing.
const site = vi.hoisted(() => ({ noTitle: false }));
vi.mock("#lib/site.ts", async (original) => {
	const actual = await original<typeof import("#lib/site.ts")>();
	return {
		...actual,
		documentTitle: (title?: string) =>
			site.noTitle ? undefined : actual.documentTitle(title),
	};
});

const children = createRawSnippet(() => ({
	render: () => "<h1>Protocols</h1>",
}));
const props = (title?: string) => ({
	title,
	pathname: "/",
	user: null as { name: string } | null,
	version: "1.2.3",
	languages: [
		{ locale: "de", label: "Deutsch 100 %" },
		{ locale: "en", label: "English (Englisch) 100 %" },
	],
	locale: "en",
	children,
});

afterEach(async () => {
	site.noTitle = false;
	await page.viewport(1024, 768);
});

describe("AppFrame in English", () => {
	useLocale("en");

	it("frames the page with the brand, navigation, content and footer", async () => {
		await page.viewport(1024, 768);
		const screen = await render(AppFrame, props("Protocols"));
		expect(document.title).toBe("Protocols · Tingbok");
		const banner = screen.getByRole("banner");
		await expect
			.element(banner.getByRole("link", { name: "Tingbok" }))
			.toHaveAttribute("href", "/");
		await expect
			.element(
				screen
					.getByRole("navigation", { name: "Main" })
					.getByRole("link", { name: "Home" }),
			)
			.toHaveAttribute("aria-current", "page");
		await expect
			.element(screen.getByRole("main").getByRole("heading", { level: 1 }))
			.toHaveTextContent("Protocols");
		const footer = screen.getByRole("contentinfo");
		await expect.element(footer.getByText("Tingbok 1.2.3")).toBeVisible();
		await expect.element(footer.getByLabelText("Language")).toHaveValue("en");
		await expect
			.element(footer.getByRole("button", { name: /^Theme: / }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("uses the site name alone as the title of a page without one", async () => {
		await render(AppFrame, props());
		expect(document.title).toBe("Tingbok");
	});

	it("leaves the title empty if there is none to set (Svelte's fallback)", async () => {
		site.noTitle = true;
		await render(AppFrame, props("Protocols"));
		expect(document.title).toBe("");
	});

	it("offers signing in, or shows the user and signing out, accessible in both themes", async () => {
		const screen = await render(AppFrame, {
			...props("Protocols"),
			pathname: "/protocols",
		});
		await expect
			.element(
				screen.getByRole("banner").getByRole("link", { name: "Sign in" }),
			)
			.toHaveAttribute("href", "/login?redirect=%2Fprotocols");
		screen.unmount();
		// The sign-in page itself does not link to itself.
		const onLogin = await render(AppFrame, {
			...props("Sign in"),
			pathname: "/login",
		});
		await expect
			.element(onLogin.getByRole("banner").getByRole("link", { name: "Home" }))
			.toBeInTheDocument();
		expect(
			onLogin.getByRole("link", { name: "Sign in" }).elements(),
		).toHaveLength(0);
		onLogin.unmount();
		const signedIn = await render(AppFrame, {
			...props("Protocols"),
			user: { name: "Ida Integration" },
		});
		const banner = signedIn.getByRole("banner");
		await expect
			.element(banner.getByText("Signed in as Ida Integration").first())
			.toBeVisible();
		await expect
			.element(banner.getByRole("link", { name: "Settings" }))
			.toHaveAttribute("href", "/settings");
		await expect
			.element(banner.getByRole("link", { name: "Sessions" }))
			.toHaveAttribute("href", "/account/sessions");
		await expect
			.element(banner.getByRole("button", { name: "Sign out" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(signedIn.container);
	});

	it("is accessible on small screens", async () => {
		await page.viewport(375, 700);
		const screen = await render(AppFrame, props("Protocols"));
		await screen.getByText("Menu").click();
		await expect
			.element(screen.getByRole("link", { name: "Home" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Sign in" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

describe("AppFrame in German", () => {
	useLocale("de");

	it("translates the navigation and the footer", async () => {
		const screen = await render(AppFrame, { ...props(), locale: "de" });
		await expect
			.element(screen.getByRole("link", { name: "Startseite" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("contentinfo").getByLabelText("Sprache"))
			.toHaveValue("de");
		await expect
			.element(screen.getByRole("link", { name: "Anmelden" }))
			.toBeVisible();
	});
});
