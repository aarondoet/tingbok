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
	"readiness: the instance migrated its database at startup",
	{ tag: ["@smoke"] },
	async ({ request }) => {
		const response = await request.get("/readyz");
		expect(response.status()).toBe(200);
		const body = await response.json();
		expect(body).toMatchObject({
			status: "ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "ok", compatibleFrom: 0 },
			},
		});
		expect(body.checks.schema.version).toBe(body.checks.schema.code);
		expect(body.checks.schema.version).toBeGreaterThan(0);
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
