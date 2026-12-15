import { randomUUID } from "node:crypto";
import { expect, test } from "./test.ts";

/*
 * The REST API as a visitor meets it: the documentation page lists the operations (readable without
 * JavaScript), the OpenAPI document is served as JSON, and a visitor who asks for a protocol's text gets
 * a JSON answer, not a page.
 */
test("the REST API documentation lists the operations and is accessible", async ({
	page,
	expectAccessible,
}) => {
	await page.goto("/docs/api");
	await expect(
		page.getByRole("heading", { level: 1, name: "REST API" }),
	).toBeVisible();
	await expect(page.getByText("GET /api/v1/meeting-types")).toBeVisible();
	await expect(
		page.getByRole("link", { name: "OpenAPI 3.1 document (JSON)" }),
	).toHaveAttribute("href", "/api/v1/openapi.json");
	await expectAccessible();
});

test(
	"the REST API documentation reads without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await page.goto("/docs/api");
		await expect(
			page.getByRole("heading", { level: 1, name: "REST API" }),
		).toBeVisible();
		await expect(
			page.getByText("GET /api/v1/protocols/{id}/markdown"),
		).toBeVisible();
	},
);

test("the OpenAPI document is served as JSON", async ({ request }) => {
	const response = await request.get("/api/v1/openapi.json");
	expect(response.status()).toBe(200);
	expect(await response.json()).toMatchObject({ openapi: "3.1.0" });
});

test("a visitor asking for a protocol's text gets a JSON answer, not a page", async ({
	request,
}) => {
	const response = await request.get(
		`/api/v1/protocols/${randomUUID()}/markdown`,
	);
	expect(response.status()).toBe(401);
	expect(response.headers()["content-type"]).toContain("application/json");
	expect(await response.json()).toEqual({ code: "unauthenticated" });
});
