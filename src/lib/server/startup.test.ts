import { afterEach, describe, expect, it, vi } from "vitest";
import { validateEnv } from "./config.ts";

// Every declared variable unset, as SvelteKit's module would export it.
vi.mock("$app/env/private", async () => {
	const { variables } = await import("../../env.ts");
	return {
		...Object.fromEntries(
			Object.keys(variables).map((name) => [name, undefined]),
		),
		OIDC_ISSUER: "http://localhost:4010",
		OIDC_CLIENT_ID: "tingbok-dev",
		OIDC_CLIENT_SECRET: "tingbok-dev-secret",
		OIDC_ADMIN_GROUP: "admin",
		SECRETS_DIR: "/nonexistent-secrets",
		STORAGE_LOCAL_DIR: "/srv/tingbok/storage",
	};
});

const KEY = Buffer.alloc(32, 1).toString("base64");
const valid = (extra: Record<string, string> = {}) =>
	validateEnv({
		PUBLIC_URL: "http://localhost:3000",
		DB_NAME: "tingbok",
		DB_USER: "app",
		DB_PASSWORD: "pw",
		SETTINGS_ENCRYPTION_KEY: KEY,
		OIDC_ISSUER: "http://localhost:4010",
		OIDC_CLIENT_ID: "tingbok-dev",
		OIDC_CLIENT_SECRET: "tingbok-dev-secret",
		OIDC_ADMIN_GROUP: "admin",
		SECRETS_DIR: "/nonexistent-secrets",
		STORAGE_LOCAL_DIR: "/srv/tingbok/storage",
		...extra,
	});

afterEach(() => {
	vi.restoreAllMocks();
	vi.resetModules();
	vi.unstubAllEnvs();
});

async function load() {
	const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	const module = await import("./startup.ts");
	return { ...module, out, err };
}

// Every test imports the server anew, which takes long on a busy machine.
describe("startup", { timeout: 30_000 }, () => {
	it("validates the configuration and logs the time zone and its source", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		const { startup, config, out } = await load();
		const result = startup(valid({ DB_HOST: "db.example.org" }));
		expect(config()).toBe(result);
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining(
				'"msg":"Instance time zone Europe/Berlin (from TZ)"',
			),
		);
		expect(out).toHaveBeenCalledWith(expect.stringContaining('"level":"warn"'));
	});

	it("applies the configured log level", async () => {
		const { startup, out } = await load();
		const { logger } = await import("./log.ts");
		startup(valid({ LOG_LEVEL: "warn" }));
		expect(logger.level).toBe("warn");
		expect(out).not.toHaveBeenCalledWith(
			expect.stringContaining("Instance time zone"),
		);
	});

	it("logs the instance indexing default", async () => {
		const { startup, out } = await load();
		startup(valid());
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining("SEO_NOINDEX is not set"),
		);
		startup(valid({ SEO_NOINDEX: "true" }));
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining('"msg":"SEO_NOINDEX is true"'),
		);
	});

	it("logs the system zone when TZ is unset", async () => {
		vi.stubEnv("TZ", "");
		const { startup, out } = await load();
		startup(valid());
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining("(system default; set TZ to choose one"),
		);
	});

	it("ends the process with a readable message when the configuration is invalid", async () => {
		const { startup, err } = await load();
		const exit = vi.fn(() => {
			throw new Error("exit");
		}) as unknown as (code: number) => never;
		expect(() => startup(validateEnv({}), exit)).toThrow("exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(err).toHaveBeenCalledWith(
			expect.stringMatching(
				/^\{"level":"fatal",.*"problems":\["PUBLIC_URL is required",.*"msg":"Invalid configuration"\}\n$/,
			),
		);
	});

	it("rethrows unexpected errors", async () => {
		const { startup } = await load();
		expect(() => startup(null as never)).toThrow(TypeError);
	});

	it("reads $app/env/private by default", async () => {
		const { startup } = await load();
		const exit = vi.fn(() => {
			throw new Error("exit");
		}) as unknown as (code: number) => never;
		expect(() => startup(undefined, exit)).toThrow("exit");
	});

	it("refuses to hand out the configuration before startup", async () => {
		const { config } = await load();
		expect(() => config()).toThrow("config() was called before startup()");
	});
});
