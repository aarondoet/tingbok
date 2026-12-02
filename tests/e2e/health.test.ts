import { expect, test } from "./test.ts";

test(
	"liveness reports ok and the app version",
	{ tag: ["@smoke"] },
	async ({ request }) => {
		const response = await request.get("/healthz");
		expect(response.status()).toBe(200);
		expect(await response.json()).toEqual({
			status: "ok",
			version: expect.stringMatching(/^\d+\.\d+\.\d+/),
		});
	},
);

test(
	"the start page is served",
	{ tag: ["@smoke", "@no-js"] },
	async ({ page }) => {
		const response = await page.goto("/");
		expect(response?.status()).toBe(200);
		await expect(page.getByRole("main")).toBeAttached();
	},
);
