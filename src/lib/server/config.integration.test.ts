import { pluginEnvSchemas } from "#lib/plugin-runtime/env-schemas.ts";
import postgres from "postgres";
import {
	GenericContainer,
	type StartedTestContainer,
	Wait,
} from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POSTGRES_IMAGE } from "../../../tests/helpers/postgres-global.ts";
import { dbConnectionOptions, resolveConfig, validateEnv } from "./config.ts";

// A password full of characters that a database URL would have to encode.
const PASSWORD = "p@ss:/?#%word";

// PostgreSQL 19 with TLS on and a self-signed certificate for localhost, generated at start.
const START_WITH_TLS = [
	"mkdir -p /certs",
	'openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout /certs/server.key -out /certs/server.crt 2>/dev/null',
	"chown postgres /certs/server.key /certs/server.crt",
	"chmod 600 /certs/server.key",
	"exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key",
].join(" && ");

let container: StartedTestContainer;
let certificate: string;

beforeAll(async () => {
	container = await new GenericContainer(POSTGRES_IMAGE)
		.withEnvironment({ POSTGRES_PASSWORD: PASSWORD })
		.withEntrypoint(["sh", "-c", START_WITH_TLS])
		.withExposedPorts(5432)
		.withWaitStrategy(
			Wait.forLogMessage(/database system is ready to accept connections/, 2),
		)
		.start();
	certificate = (await container.exec(["cat", "/certs/server.crt"])).output;
});

afterAll(async () => {
	await container?.stop();
});

/** Connects with the options the config module derives and reports whether TLS is in use. */
async function connect(env: Record<string, string>): Promise<boolean> {
	const config = resolveConfig(
		validateEnv({
			PUBLIC_URL: "http://localhost:3000",
			DB_HOST: container.getHost(),
			DB_PORT: String(container.getMappedPort(5432)),
			DB_NAME: "postgres",
			DB_USER: "postgres",
			DB_PASSWORD: PASSWORD,
			SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
			OIDC_ISSUER: "http://localhost:4010",
			OIDC_CLIENT_ID: "tingbok-dev",
			OIDC_CLIENT_SECRET: "tingbok-dev-secret",
			OIDC_ADMIN_GROUP: "admin",
			STORAGE_LOCAL_DIR: "/srv/tingbok/storage",
			SECRETS_DIR: "/nonexistent-secrets",
			...env,
		}),
		{ pluginSchemas: pluginEnvSchemas() },
	);
	const sql = postgres({
		...dbConnectionOptions(config.db),
		max: 1,
		connect_timeout: 10,
	});
	try {
		// raw-sql: reads the connection's own TLS state from a system view.
		const [row] =
			await sql`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`;
		return row!.ssl as boolean;
	} finally {
		await sql.end();
	}
}

describe("DB_SSL against a TLS-enabled PostgreSQL", () => {
	it("off: connects without TLS", async () => {
		expect(await connect({ DB_SSL: "off" })).toBe(false);
	});

	it("no-verify: connects with TLS and accepts the self-signed certificate", async () => {
		expect(await connect({ DB_SSL: "no-verify" })).toBe(true);
	});

	it("verify: rejects the self-signed certificate", async () => {
		await expect(connect({ DB_SSL: "verify" })).rejects.toThrow(
			/self[- ]signed certificate/i,
		);
	});

	it("verify: accepts it when DB_SSL_CA names it as the CA", async () => {
		expect(await connect({ DB_SSL: "verify", DB_SSL_CA: certificate })).toBe(
			true,
		);
	});
});
