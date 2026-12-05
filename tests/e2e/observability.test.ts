import { E2E_METRICS_TOKEN } from "./metrics-token.ts";
import { expect, test } from "./test.ts";

test("metrics answer only with the bearer token, and report this instance", async ({
	request,
}) => {
	expect((await request.get("/metrics")).status()).toBe(401);
	expect(
		(
			await request.get("/metrics", {
				headers: { authorization: "Bearer not-the-token" },
			})
		).status(),
	).toBe(401);
	const response = await request.get("/metrics", {
		headers: { authorization: `Bearer ${E2E_METRICS_TOKEN}` },
	});
	expect(response.status()).toBe(200);
	const text = await response.text();
	expect(text).toContain("tingbok_ready 1");
	expect(text).toContain(
		'tingbok_readiness_check{check="database",status="ok"} 1',
	);
	expect(text).not.toContain(E2E_METRICS_TOKEN);
});

test("every answer names its request, and a caller's well-formed ID is kept", async ({
	request,
}) => {
	const kept = await request.get("/healthz", {
		headers: { "x-request-id": "e2e-request.1" },
	});
	expect(kept.headers()["x-request-id"]).toBe("e2e-request.1");
	const replaced = await request.get("/healthz", {
		headers: { "x-request-id": "not valid!" },
	});
	expect(replaced.headers()["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
});
