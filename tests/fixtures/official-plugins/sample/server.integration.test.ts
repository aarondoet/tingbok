import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { expect, it } from "vitest";
import { useTestDatabase } from "../../../helpers/postgres.ts";
import manifest from "./manifest.ts";
import server from "./server.ts";

const { env } = await useTestDatabase();
const database = () => databaseFromEnv(env);
const plugin: TestPlugin = { manifest, server };

for (const check of conformanceChecks({
	plugins: [plugin],
	id: "tingbok:sample",
	database,
})) {
	it(check.name, check.run);
}

it("reads the names in its action", async () => {
	const host = await createTestHost({
		plugins: [plugin],
		database: database(),
	});
	try {
		const { def } = host.action("tingbok:sample", "greet")!;
		expect(def.permission).toBe("tingbok:sample.greet");
		await expect(def.handler({ names: "- Ada" }, {} as never)).resolves.toEqual(
			{ names: ["Ada"] },
		);
	} finally {
		await host.close();
	}
});
