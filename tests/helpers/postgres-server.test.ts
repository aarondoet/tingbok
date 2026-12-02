import { describe, expect, it } from "vitest";
import { serverFromEnv } from "./postgres-server.ts";

describe("serverFromEnv", () => {
	it("uses Testcontainers when DB_NAME is unset", () => {
		expect(serverFromEnv({ DB_HOST: "db" })).toBeUndefined();
	});

	it("applies the app's defaults", () => {
		expect(serverFromEnv({ DB_NAME: "postgres", DB_USER: "app" })).toEqual({
			host: "localhost",
			port: 5432,
			user: "app",
			password: "",
			database: "postgres",
			ssl: false,
		});
	});

	it("reads every variable", () => {
		expect(
			serverFromEnv({
				DB_HOST: "db",
				DB_PORT: "6543",
				DB_NAME: "postgres",
				DB_USER: "app",
				DB_PASSWORD: "p@ss:/?#%",
				DB_SSL: "no-verify",
			}),
		).toEqual({
			host: "db",
			port: 6543,
			user: "app",
			password: "p@ss:/?#%",
			database: "postgres",
			ssl: "require",
		});
	});

	it("requires DB_USER", () => {
		expect(() => serverFromEnv({ DB_NAME: "postgres" })).toThrow(/DB_USER/);
	});

	it("rejects DB_SSL=verify", () => {
		expect(() =>
			serverFromEnv({ DB_NAME: "postgres", DB_USER: "app", DB_SSL: "verify" }),
		).toThrow(/DB_SSL/);
	});
});
