import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../tests/helpers/plugin-client/slots.ts";
import UserEntry from "../../../tests/helpers/plugin-client/UserEntry.svelte";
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
		const account = banner.getByRole("button", { name: "Ida Integration" });
		await expect.element(account).toBeVisible();
		await account.click();
		await expect
			.element(signedIn.getByRole("menuitem", { name: "Settings" }))
			.toHaveAttribute("href", "/settings");
		// The sessions are reached from the settings page, not from this menu.
		expect(
			signedIn.getByRole("menuitem", { name: "Sessions" }).query(),
		).toBeNull();
		expect(account.element().querySelector("svg")).not.toBeNull();
		await expect
			.element(signedIn.getByRole("menuitem", { name: "Sign out" }))
			.toBeVisible();
		expect(
			signedIn.getByRole("menuitem", { name: "Administration" }).query(),
		).toBeNull();
		await expectNoAxeViolationsInBothThemes(signedIn.container);
	});

	it("adds the entries of plugins to the user menu, on wide and on small screens", async () => {
		await page.viewport(1024, 768);
		const show = () =>
			render(Provide, {
				props: {
					runtime: runtimeWithSlots({ "nav.user": UserEntry }),
					target: AppFrame,
					props: { ...props("Protocols"), user: { name: "Ida Integration" } },
				},
			});
		const wide = await show();
		await wide.getByRole("button", { name: "Ida Integration" }).click();
		const entries = wide.getByRole("menuitem");
		await expect.element(entries.nth(1)).toHaveTextContent("API tokens");
		await expect
			.element(entries.nth(1))
			.toHaveAttribute("href", "/plugins/acme/tokens");
		await expectNoAxeViolationsInBothThemes(wide.container);
		wide.unmount();

		await page.viewport(400, 700);
		const small = await show();
		await small.getByText("Menu", { exact: true }).click();
		await expect
			.element(small.getByRole("link", { name: "API tokens" }))
			.toHaveAttribute("href", "/plugins/acme/tokens");
		await expectNoAxeViolationsInBothThemes(small.container);
	});

	it("shows the administration sidebar and link to an administrator on an admin page", async () => {
		const screen = await render(AppFrame, {
			...props("Audit log"),
			pathname: "/admin/audit",
			user: { name: "Ada Admin" },
			adminSections: ["plugins", "audit"],
		});
		const sidebar = screen.getByRole("complementary", {
			name: "Administration",
		});
		await expect
			.element(sidebar.getByRole("link", { name: "Audit log" }))
			.toHaveAttribute("aria-current", "page");
		await expect
			.element(sidebar.getByRole("link", { name: "Plugins" }))
			.toHaveAttribute("href", "/admin/plugins");
		await screen.getByRole("button", { name: "Ada Admin" }).click();
		await expect
			.element(screen.getByRole("menuitem", { name: "Administration" }))
			.toHaveAttribute("href", "/admin/plugins");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows the settings sidebar on the settings pages of a signed-in user", async () => {
		const screen = await render(AppFrame, {
			...props("Settings"),
			pathname: "/settings",
			user: { name: "Ida Integration" },
		});
		await expect
			.element(
				screen
					.getByRole("complementary", { name: "Settings" })
					.getByRole("link", { name: "Preferences" }),
			)
			.toHaveAttribute("aria-current", "page");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("links to the documentation in the footer, and lists it in the sidebar of its pages", async () => {
		const screen = await render(AppFrame, {
			...props("Webhooks"),
			pathname: "/docs/webhooks",
			docs: [
				{
					id: "admin",
					pages: [
						{ href: "/docs/webhooks", title: "Webhooks", audience: "admin" },
					],
				},
			],
		});
		await expect
			.element(
				screen
					.getByRole("contentinfo")
					.getByRole("link", { name: "Documentation" }),
			)
			.toHaveAttribute("href", "/docs");
		const sidebar = screen.getByRole("complementary", {
			name: "Documentation",
		});
		await expect
			.element(
				sidebar
					.getByRole("list", { name: "Administration" })
					.getByRole("link", { name: "Webhooks" }),
			)
			.toHaveAttribute("aria-current", "page");
		await expect
			.element(sidebar.getByRole("link", { name: "Overview" }))
			.toHaveAttribute("href", "/docs");
		await expectNoAxeViolationsInBothThemes(screen.container);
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
