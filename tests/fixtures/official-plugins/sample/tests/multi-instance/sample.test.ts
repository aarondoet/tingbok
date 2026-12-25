import { expect, it } from "vitest";
import { useTestDatabase } from "../../../../../helpers/postgres.ts";
import {
	startInstances,
	until,
} from "../../../../../multi-instance/harness.ts";
import { PUBLIC_URL } from "../../../../../multi-instance/session.ts";

/* The build has the plugin through the image builder; an administrator enables it on one instance. */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

const page = (url: string) => fetch(`${url}/p/x/tingbok/sample/hello`);

it("is installed but disabled at the first start, and served by every instance once enabled", async () => {
	for (const { url } of [a!, b!]) expect((await page(url)).status).toBe(404);

	const enabled = await fetch(
		`${a!.url}/test/plugin-pages?active=tingbok:sample`,
	);
	expect(enabled.status).toBe(200);

	await until(async () => (await page(b!.url)).status === 200);
	expect(await (await page(b!.url)).text()).toContain("Official sample");
	expect((await page(a!.url)).status).toBe(200);
});
