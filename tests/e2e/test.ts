import { randomBytes } from "node:crypto";
import { expect, test as base } from "@playwright/test";
import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
import { loginAs, type TestUser } from "../helpers/login.ts";

/** The e2e `test` with the project's fixtures. Tag journeys with @smoke and @no-js as needed. */
export const test = base.extend<{
	/** Fails the journey when the page reports a Content-Security-Policy violation (automatic). */
	cspViolations: void;
	loginAs: (user: TestUser) => Promise<void>;
	expectAccessible: () => Promise<void>;
	/**
	 * Opens `url` and waits until the page is hydrated (`data-hydrated` on `<html>`, set by the root
	 * layout). Use it before clicks or keys that need JavaScript: an earlier click is a plain link or
	 * form post, or does nothing. Not in the no-js project, where the page never hydrates.
	 */
	gotoHydrated: (url: string) => Promise<void>;
}>({
	// A client address of its own for every test (the e2e server reads it from X-Forwarded-For),
	// so parallel tests never share a per-address limit such as the sign-in rate limit.
	extraHTTPHeaders: async ({ extraHTTPHeaders }, use) => {
		await use({
			...extraHTTPHeaders,
			"x-forwarded-for": `10.${[...randomBytes(3)].join(".")}`,
		});
	},
	cspViolations: [
		async ({ page }, use) => {
			const violations: string[] = [];
			await page.exposeFunction("reportCspViolation", (report: string) => {
				violations.push(report);
			});
			await page.addInitScript(() => {
				document.addEventListener("securitypolicyviolation", (event) => {
					const report = (window as unknown as Record<string, unknown>)
						.reportCspViolation as (text: string) => void;
					report(
						`${event.violatedDirective} blocked ${event.blockedURI || "inline"} on ${location.pathname}`,
					);
				});
			});
			await use();
			expect(violations, "Content-Security-Policy violations").toEqual([]);
		},
		{ auto: true },
	],
	loginAs: async ({ page }, use) => {
		await use((user) => loginAs(page, user));
	},
	expectAccessible: async ({ page }, use) => {
		await use(() => expectNoAxeViolations(page));
	},
	gotoHydrated: async ({ page }, use) => {
		await use(async (url) => {
			await page.goto(url);
			await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
		});
	},
});

export { expect } from "@playwright/test";
