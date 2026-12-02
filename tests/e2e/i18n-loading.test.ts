import { expect, test } from "./test.ts";

/** The locale of a per-locale message file (`/_app/immutable/i18n/<hash>.<locale>.js`). */
const sidecarLocale = (url: string) =>
	/\/_app\/immutable\/i18n\/[0-9a-f]+\.([A-Za-z-]+)\.js$/.exec(url)?.[1];

test.describe("per-locale message files", () => {
	// e2e builds include a French test source that translates some core messages.
	test.use({ locale: "fr-FR" });

	test(
		"a French page loads only the French and English message files of its chunks",
		{ tag: ["@smoke"] },
		async ({ page }) => {
			const locales = new Set<string>();
			page.on("request", (request) => {
				const locale = sidecarLocale(request.url());
				if (locale) locales.add(locale);
			});
			const response = await page.goto("/");
			await page.waitForLoadState("networkidle");
			expect([...locales].sort()).toEqual(["en", "fr"]);
			await expect(page.getByLabel("Langue")).toBeVisible();
			// The untranslated button falls back to English.
			await expect(
				page.getByRole("button", { name: "Change language" }),
			).toBeVisible();
			// The server preloads the files with the page's chunks.
			expect(await response!.text()).toMatch(
				/<link rel="modulepreload" href="[^"]*_app\/immutable\/i18n\/[0-9a-f]+\.fr\.js">/,
			);
		},
	);

	test("a message file holds only its locale", async ({ page }) => {
		const files: string[] = [];
		page.on("request", (request) => {
			if (sidecarLocale(request.url()) === "fr") files.push(request.url());
		});
		await page.goto("/");
		await page.waitForLoadState("networkidle");
		const french = (
			await Promise.all(
				files.map(async (url) => (await page.request.get(url)).text()),
			)
		).join("\n");
		expect(french).toContain("Langue");
		for (const other of ["Sprache", '"Language"', "Change language"]) {
			expect(french).not.toContain(other);
		}
	});

	test(
		"client-side navigation into a lazily loaded chunk renders its texts without a flash",
		{ tag: ["@smoke"] },
		async ({ page }) => {
			await page.goto("/test/i18n");
			await page.waitForLoadState("networkidle");
			const lazyFiles: string[] = [];
			page.on("request", (request) => {
				const locale = sidecarLocale(request.url());
				if (locale) lazyFiles.push(locale);
			});
			await page.evaluate(() => {
				const seen: string[] = [];
				(window as unknown as { seen: string[] }).seen = seen;
				new MutationObserver((records) => {
					for (const record of records) {
						for (const node of record.addedNodes) {
							seen.push(node.textContent ?? "");
						}
					}
				}).observe(document.body, {
					childList: true,
					subtree: true,
					characterData: true,
				});
			});
			await page.getByRole("link", { name: "Langue" }).click();
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(
				"Cette langue n'est pas disponible.",
			);
			const seen = await page.evaluate(
				() => (window as unknown as { seen: string[] }).seen,
			);
			expect(seen.join("|")).not.toContain("language_picker_unavailable");
			expect(seen.join("|")).not.toContain("This language is not available.");
			expect(lazyFiles).toEqual(["fr"]);
		},
	);
});
