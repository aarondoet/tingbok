import {
	NO_OUTBOUND_POLICY,
	parseOutboundPolicy,
} from "#lib/server/http/outbound-policy.ts";
import type { EnvValues } from "../../env.ts";
import * as v from "valibot";
import { pluginEnvSchemas } from "#lib/plugin-runtime/env-schemas.ts";
import { outboundAllowList } from "@tingbok/plugin-sdk";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type Config,
	ConfigError,
	dbConnectionOptions,
	describeSources,
	isProductionEnv,
	readSecretFile,
	reportConfigError,
	resolveConfig,
	tlsOptions,
	validateEnv,
	auditPurgeUser,
	schemaOwner,
} from "./config.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");
const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
const berlin = () => ({ zone: "Europe/Berlin", source: "TZ" as const });
const noFiles = () => undefined;

const base = {
	PUBLIC_URL: "https://tingbok.example.org",
	DB_NAME: "tingbok",
	DB_USER: "app",
	DB_PASSWORD: "p@ss:/?#%word",
	SETTINGS_ENCRYPTION_KEY: KEY,
	OIDC_ISSUER: "https://sso.example.org/realms/main",
	OIDC_CLIENT_ID: "tingbok",
	OIDC_CLIENT_SECRET: "client-secret",
	OIDC_ADMIN_GROUP: "/tingbok/admins",
	STORAGE_LOCAL_DIR: "/srv/tingbok/storage",
};

function configFrom(
	env: Record<string, string | undefined>,
	files: Record<string, string> = {},
): Config {
	return resolveConfig(validateEnv(env), {
		timezone: berlin,
		pluginSchemas: pluginEnvSchemas(),
		readFile: (path) => files[path],
	});
}

function problemsOf(
	env: Record<string, string | undefined>,
	files: Record<string, string> = {},
): string[] {
	try {
		configFrom(env, files);
	} catch (error) {
		expect(error).toBeInstanceOf(ConfigError);
		return (error as ConfigError).problems;
	}
	throw new Error("expected an invalid configuration");
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("resolveConfig", () => {
	it("applies the database defaults", () => {
		const config = configFrom(base);
		expect(config.publicUrl).toBe("https://tingbok.example.org");
		expect(config.appVersion).toBeUndefined();
		expect(config.timezone).toEqual({ zone: "Europe/Berlin", source: "TZ" });
		expect(config.db).toMatchObject({
			host: "localhost",
			port: 5432,
			database: "tingbok",
			user: "app",
			ssl: "off",
			ca: undefined,
			bus: { host: "localhost", port: 5432 },
			poolMax: 10,
			migrator: undefined,
		});
		expect(config.db.password.reveal()).toBe("p@ss:/?#%word");
		expect(config.settingsEncryptionKey.reveal()).toEqual(
			new Uint8Array(32).fill(7),
		);
		expect(config.logLevel).toBe("info");
		expect(config.warnings).toEqual([]);
	});

	it("reads the outgoing allow-lists of webhooks and of each plugin's own variable, and refuses an invalid one", () => {
		expect(
			configFrom({
				...base,
				CALDAV_ALLOW_PRIVATE: "http://mycalendar1,*.lan.example",
			}).plugins["builtin:calendar"],
		).toEqual({
			values: {
				CALDAV_ALLOW_PRIVATE: parseOutboundPolicy(
					"http://mycalendar1,*.lan.example",
				),
			},
			policy: parseOutboundPolicy("http://mycalendar1,*.lan.example"),
		});
		expect(
			configFrom({ ...base, WEBHOOK_ALLOW_PRIVATE: "http://*" }).webhooks,
		).toEqual({ policy: parseOutboundPolicy("http://*") });
		expect(
			configFrom({ ...base, PRINTER_ALLOW_PRIVATE: "http://printer1,*.lan" })
				.plugins["builtin:printer"]?.policy,
		).toEqual(parseOutboundPolicy("http://printer1,*.lan"));
		expect(configFrom(base).plugins["builtin:printer"]?.policy).toEqual(
			NO_OUTBOUND_POLICY,
		);
		expect(() =>
			resolveConfig(
				{
					...validateEnv(base),
					PRINTER_ALLOW_PRIVATE: "host/path",
				} as unknown as EnvValues,
				{
					timezone: berlin,
					readFile: noFiles,
					pluginSchemas: pluginEnvSchemas(),
				},
			),
		).toThrow('PRINTER_ALLOW_PRIVATE: "host/path" is not');
		expect(() =>
			validateEnv({ ...base, WEBHOOK_ALLOW_PRIVATE: "https://*,host/path" }),
		).toThrow('WEBHOOK_ALLOW_PRIVATE: "https://*" is not allowed');
		expect(() =>
			resolveConfig(
				{
					...validateEnv(base),
					CALDAV_ALLOW_PRIVATE: "host/path",
				} as unknown as EnvValues,
				{
					timezone: berlin,
					readFile: noFiles,
					pluginSchemas: pluginEnvSchemas(),
				},
			),
		).toThrow('CALDAV_ALLOW_PRIVATE: "host/path" is not');
	});

	it("reads WEBHOOK_ALLOW_PRIVATE as an allow-list that is empty by default, where * allows every private address", () => {
		expect(configFrom(base).webhooks).toEqual({ policy: NO_OUTBOUND_POLICY });
		expect(
			configFrom({ ...base, WEBHOOK_ALLOW_PRIVATE: "*" }).webhooks,
		).toEqual({ policy: parseOutboundPolicy("*") });
	});

	it("reads SEO_NOINDEX as an optional boolean", () => {
		expect(configFrom(base).seoNoindex).toBeUndefined();
		expect(configFrom({ ...base, SEO_NOINDEX: "true" }).seoNoindex).toBe(true);
		expect(configFrom({ ...base, SEO_NOINDEX: "1" }).seoNoindex).toBe(true);
		expect(configFrom({ ...base, SEO_NOINDEX: "false" }).seoNoindex).toBe(
			false,
		);
		expect(configFrom({ ...base, SEO_NOINDEX: "0" }).seoNoindex).toBe(false);
	});

	it("reads the log level", () => {
		expect(configFrom({ ...base, LOG_LEVEL: "debug" }).logLevel).toBe("debug");
	});

	it("reads every database setting and a separate bus host and port", () => {
		const config = configFrom({
			...base,
			DB_HOST: "db.internal",
			DB_PORT: "6432",
			DB_SSL: "verify",
			DB_SSL_CA: PEM,
			DB_BUS_HOST: "db-direct.internal",
			DB_BUS_PORT: "5432",
			APP_VERSION: "1.2.3",
		});
		expect(config.db).toMatchObject({
			host: "db.internal",
			port: 6432,
			ssl: "verify",
			bus: { host: "db-direct.internal", port: 5432 },
		});
		expect(config.db.ca?.reveal()).toBe(PEM);
		expect(config.appVersion).toBe("1.2.3");
	});

	it("reads the pool size and a separate migrator login", () => {
		const config = configFrom({
			...base,
			DB_POOL_MAX: "25",
			DB_MIGRATE_USER: "owner",
			DB_MIGRATE_PASSWORD: "m1gr@te",
		});
		expect(config.db.poolMax).toBe(25);
		expect(config.db.migrator?.user).toBe("owner");
		expect(config.db.migrator?.password.reveal()).toBe("m1gr@te");
		expect(JSON.stringify(config)).not.toContain("m1gr@te");
	});

	it("rejects a pool size outside 1 to 100", () => {
		for (const value of ["0", "101", "ten", "2.5"]) {
			expect(() => validateEnv({ ...base, DB_POOL_MAX: value })).toThrow(
				"DB_POOL_MAX must be a whole number from 1 to 100",
			);
		}
	});

	it("reads the bus settings and has defaults for them", () => {
		expect(configFrom(base).bus).toEqual({
			heartbeatIntervalSeconds: 5,
			heartbeatTimeoutSeconds: 15,
			queueUsageWarn: 0.5,
		});
		expect(
			configFrom({
				...base,
				BUS_HEARTBEAT_INTERVAL_SECONDS: "2",
				BUS_HEARTBEAT_TIMEOUT_SECONDS: "9",
				BUS_QUEUE_USAGE_WARN: "0.25",
			}).bus,
		).toEqual({
			heartbeatIntervalSeconds: 2,
			heartbeatTimeoutSeconds: 9,
			queueUsageWarn: 0.25,
		});
	});

	it("rejects bus settings that are out of range", () => {
		for (const name of [
			"BUS_HEARTBEAT_INTERVAL_SECONDS",
			"BUS_HEARTBEAT_TIMEOUT_SECONDS",
		]) {
			for (const value of ["0", "1.5", "soon"]) {
				expect(() => validateEnv({ ...base, [name]: value })).toThrow(
					`${name} must be a whole number of seconds (1 or more)`,
				);
			}
		}
		for (const value of ["0", "1.5", "-1", "half"]) {
			expect(() =>
				validateEnv({ ...base, BUS_QUEUE_USAGE_WARN: value }),
			).toThrow("BUS_QUEUE_USAGE_WARN must be a number above 0 and at most 1");
		}
		expect(
			configFrom({ ...base, BUS_QUEUE_USAGE_WARN: "1" }).bus.queueUsageWarn,
		).toBe(1);
	});

	it("requires the heartbeat timeout to exceed the interval", () => {
		expect(
			problemsOf({
				...base,
				BUS_HEARTBEAT_INTERVAL_SECONDS: "10",
				BUS_HEARTBEAT_TIMEOUT_SECONDS: "10",
			}),
		).toEqual([
			"BUS_HEARTBEAT_TIMEOUT_SECONDS must be greater than BUS_HEARTBEAT_INTERVAL_SECONDS",
		]);
	});

	it("requires the migrator user and password together", () => {
		expect(problemsOf({ ...base, DB_MIGRATE_USER: "owner" })).toEqual([
			"DB_MIGRATE_PASSWORD is required: set DB_MIGRATE_PASSWORD or DB_MIGRATE_PASSWORD_FILE, or provide /run/secrets/db_migrate_password when DB_MIGRATE_USER is set",
		]);
		expect(problemsOf({ ...base, DB_MIGRATE_PASSWORD: "x" })).toEqual([
			"DB_MIGRATE_USER is required when DB_MIGRATE_PASSWORD is set",
		]);
		const both = problemsOf({
			...base,
			DB_MIGRATE_USER: "owner",
			DB_MIGRATE_PASSWORD: "x",
			DB_MIGRATE_PASSWORD_FILE: "/pw",
		});
		expect(both).toHaveLength(1);
		expect(both[0]).toContain("DB_MIGRATE_PASSWORD_FILE");
	});

	it("reads a separate audit purge login", () => {
		const config = configFrom({
			...base,
			DB_AUDIT_PURGE_USER: "purger",
			DB_AUDIT_PURGE_PASSWORD: "pur&e",
		});
		expect(config.db.auditPurger?.user).toBe("purger");
		expect(config.db.auditPurger?.password.reveal()).toBe("pur&e");
		expect(JSON.stringify(config)).not.toContain("pur&e");
	});

	it("requires the audit purge user and password together", () => {
		expect(problemsOf({ ...base, DB_AUDIT_PURGE_USER: "purger" })).toEqual([
			"DB_AUDIT_PURGE_PASSWORD is required: set DB_AUDIT_PURGE_PASSWORD or DB_AUDIT_PURGE_PASSWORD_FILE, or provide /run/secrets/db_audit_purge_password when DB_AUDIT_PURGE_USER is set",
		]);
		expect(problemsOf({ ...base, DB_AUDIT_PURGE_PASSWORD: "x" })).toEqual([
			"DB_AUDIT_PURGE_USER is required when DB_AUDIT_PURGE_PASSWORD is set",
		]);
	});

	it("reads the audit retention in days, unset by default", () => {
		expect(configFrom(base).audit).toEqual({ retentionDays: undefined });
		expect(configFrom({ ...base, AUDIT_RETENTION_DAYS: "365" }).audit).toEqual({
			retentionDays: 365,
		});
		for (const value of ["0", "-1", "a year", "1.5"]) {
			expect(() =>
				validateEnv({ ...base, AUDIT_RETENTION_DAYS: value }),
			).toThrow(
				"AUDIT_RETENTION_DAYS must be a whole number of days (1 or more)",
			);
		}
	});

	it("switches the plugin update check on with 1, off by default", () => {
		expect(configFrom(base).pluginUpdates).toEqual({ enabled: false });
		expect(
			configFrom({ ...base, PLUGIN_UPDATE_CHECK: "1" }).pluginUpdates,
		).toEqual({ enabled: true });
		expect(() => validateEnv({ ...base, PLUGIN_UPDATE_CHECK: "yes" })).toThrow(
			"PLUGIN_UPDATE_CHECK must be 1 or 0",
		);
	});

	it("chooses the worker mode: all by default, only or disabled by switch, never both", () => {
		expect(configFrom(base).workers).toEqual({ mode: "all" });
		expect(configFrom({ ...base, WORKER_ONLY: "1" }).workers).toEqual({
			mode: "only",
		});
		expect(configFrom({ ...base, WORKER_DISABLED: "true" }).workers).toEqual({
			mode: "disabled",
		});
		expect(configFrom({ ...base, WORKER_DISABLED: "0" }).workers).toEqual({
			mode: "all",
		});
		expect(
			problemsOf({ ...base, WORKER_ONLY: "1", WORKER_DISABLED: "1" }),
		).toEqual(["WORKER_ONLY and WORKER_DISABLED cannot both be set"]);
		expect(() => validateEnv({ ...base, WORKER_ONLY: "yes" })).toThrow(
			"WORKER_ONLY must be 1 or 0",
		);
	});

	it("ignores DATABASE_URL entirely", () => {
		const config = configFrom({
			...base,
			DATABASE_URL: "postgres://other:secret@elsewhere:1/x",
		});
		expect(JSON.stringify(config)).not.toContain("elsewhere");
		expect(config.db.host).toBe("localhost");
	});

	it("never exposes secrets when serialised", () => {
		const text = JSON.stringify(configFrom(base));
		expect(text).not.toContain("p@ss");
		expect(text).not.toContain(KEY);
	});

	it("resolves secrets from _FILE and from the secrets directory", () => {
		const config = configFrom(
			{
				...base,
				DB_PASSWORD: undefined,
				DB_PASSWORD_FILE: "/run/pw",
				SETTINGS_ENCRYPTION_KEY: undefined,
				SECRETS_DIR: "/s",
			},
			{ "/run/pw": "from-file\n", "/s/settings_encryption_key": `${KEY}\n` },
		);
		expect(config.db.password.reveal()).toBe("from-file");
		expect(config.secretSources).toEqual({
			DB_PASSWORD: "secret from /run/pw (DB_PASSWORD_FILE)",
			DB_MIGRATE_PASSWORD: "unset",
			DB_AUDIT_PURGE_PASSWORD: "unset",
			DB_SSL_CA: "unset",
			SETTINGS_ENCRYPTION_KEY: "secret from /s/settings_encryption_key",
			OIDC_CLIENT_SECRET: "secret from the variable OIDC_CLIENT_SECRET",
			STORAGE_S3_SECRET_ACCESS_KEY: "unset",
			METRICS_TOKEN: "unset",
		});
	});

	it("reads the instance name, or picks a new random one at each start", () => {
		expect(configFrom({ ...base, INSTANCE_ID: "node-a.1_x" }).instanceId).toBe(
			"node-a.1_x",
		);
		const fresh = resolveConfig(validateEnv(base), {
			timezone: berlin,
			readFile: noFiles,
			pluginSchemas: pluginEnvSchemas(),
			newInstanceId: () => "generated",
		});
		expect(fresh.instanceId).toBe("generated");
		expect(configFrom(base).instanceId).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("rejects an instance name with other characters or longer than 64", () => {
		expect(problemsOf({ ...base, INSTANCE_ID: "node a" }).join()).toContain(
			"INSTANCE_ID must be 1 to 64 letters, digits, '.', '_' or '-'",
		);
		expect(
			problemsOf({ ...base, INSTANCE_ID: "x".repeat(65) }).join(),
		).toContain("INSTANCE_ID must be 1 to 64");
	});

	it("reads the metrics token from its variable or its _FILE form, and has none by default", () => {
		expect(configFrom(base).metricsToken).toBeUndefined();
		const config = configFrom(
			{ ...base, METRICS_TOKEN: undefined, METRICS_TOKEN_FILE: "/run/metrics" },
			{ "/run/metrics": "metrics-from-file\n" },
		);
		expect(config.metricsToken?.reveal()).toBe("metrics-from-file");
		expect(config.secretSources.METRICS_TOKEN).toBe(
			"secret from /run/metrics (METRICS_TOKEN_FILE)",
		);
		expect(
			JSON.stringify(configFrom({ ...base, METRICS_TOKEN: "m-token" })),
		).not.toContain("m-token");
	});

	it("reports every missing required variable at once", () => {
		expect(problemsOf({})).toEqual([
			"PUBLIC_URL is required",
			"DB_NAME is required",
			"DB_USER is required",
			"OIDC_ISSUER is required",
			"OIDC_CLIENT_ID is required",
			"OIDC_ADMIN_GROUP is required",
			"DB_PASSWORD is required: set DB_PASSWORD or DB_PASSWORD_FILE, or provide /run/secrets/db_password",
			"SETTINGS_ENCRYPTION_KEY is required: set SETTINGS_ENCRYPTION_KEY or SETTINGS_ENCRYPTION_KEY_FILE, or provide /run/secrets/settings_encryption_key",
			"OIDC_CLIENT_SECRET is required: set OIDC_CLIENT_SECRET or OIDC_CLIENT_SECRET_FILE, or provide /run/secrets/oidc_client_secret",
			"STORAGE_LOCAL_DIR is required when STORAGE_BACKEND is local",
		]);
	});

	it("reports secret errors once, naming the variables but not the values", () => {
		const problems = problemsOf({
			...base,
			DB_PASSWORD_FILE: "/pw",
			SETTINGS_ENCRYPTION_KEY: undefined,
			SETTINGS_ENCRYPTION_KEY_FILE: "/missing",
			DB_SSL_CA_FILE: "/missing-ca",
		});
		expect(problems).toEqual([
			"DB_PASSWORD and DB_PASSWORD_FILE are both set; set only one of them",
			"DB_SSL_CA_FILE points to /missing-ca, which does not exist",
			"SETTINGS_ENCRYPTION_KEY_FILE points to /missing, which does not exist",
		]);
		expect(problems.join()).not.toContain("p@ss");
	});

	it.each([
		["too short", Buffer.alloc(16).toString("base64")],
		["too long", Buffer.alloc(33).toString("base64")],
		["not base64", "x".repeat(44)],
	])("rejects an encryption key that is %s", (_case, key) => {
		expect(problemsOf({ ...base, SETTINGS_ENCRYPTION_KEY: key })).toEqual([
			"SETTINGS_ENCRYPTION_KEY must be the base64 encoding of exactly 32 bytes (generate one with `openssl rand -base64 32`)",
		]);
	});

	it("rejects a CA that is not a PEM certificate", () => {
		expect(
			problemsOf({ ...base, DB_SSL: "verify", DB_SSL_CA: "not a pem" }),
		).toEqual([
			"DB_SSL_CA must be a PEM certificate (-----BEGIN CERTIFICATE-----)",
		]);
	});

	it("warns about a CA that is not used and about plain text to a remote host", () => {
		expect(
			configFrom({ ...base, DB_SSL: "no-verify", DB_SSL_CA: PEM }).warnings,
		).toEqual(['DB_SSL_CA is ignored because DB_SSL is "no-verify"']);
		expect(configFrom({ ...base, DB_HOST: "db.example.org" }).warnings).toEqual(
			[
				'DB_SSL is "off" for the non-local database host db.example.org: the connection is not encrypted',
			],
		);
		for (const host of ["localhost", "127.0.0.1", "::1"]) {
			expect(configFrom({ ...base, DB_HOST: host }).warnings).toEqual([]);
		}
	});

	it("reports an invalid TZ with the other problems", () => {
		const timezone = () => {
			throw new RangeError(
				'TZ must be an IANA time zone such as Europe/Berlin, got "Mars"',
			);
		};
		expect(() =>
			resolveConfig(validateEnv({ ...base, DB_NAME: undefined }), {
				timezone,
				readFile: noFiles,
				pluginSchemas: pluginEnvSchemas(),
			}),
		).toThrow(
			'Invalid configuration:\n  - DB_NAME is required\n  - TZ must be an IANA time zone such as Europe/Berlin, got "Mars"',
		);
	});

	it("resolves the time zone and reads files itself by default", () => {
		const config = resolveConfig(
			validateEnv({ ...base, SECRETS_DIR: "/nonexistent-secrets" }),
			{ timezone: berlin, pluginSchemas: pluginEnvSchemas() },
		);
		expect(config.timezone.zone).toBeTypeOf("string");
	});
});

describe("validateEnv", () => {
	it("checks formats with the src/env.ts schemas", () => {
		expect(() =>
			validateEnv({
				PUBLIC_URL: "ftp://x",
				DB_PORT: "70000",
				DB_SSL: "maybe",
				DB_BUS_PORT: "x",
				LOG_LEVEL: "verbose",
			}),
		).toThrow(
			[
				"Invalid configuration:",
				"  - PUBLIC_URL must be an absolute http:// or https:// URL",
				"  - DB_PORT must be a port number (1-65535)",
				"  - DB_SSL must be one of verify, no-verify, off",
				"  - DB_BUS_PORT must be a port number (1-65535)",
				"  - LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, silent",
			].join("\n"),
		);
	});

	it("names the variable when a message does not", () => {
		expect(() => validateEnv({ DB_HOST: 5 as unknown as string })).toThrow(
			/ - DB_HOST: Invalid type/,
		);
	});

	it("reads the process environment by default", () => {
		vi.stubEnv("DB_SSL", "nope");
		expect(() => validateEnv()).toThrow(/DB_SSL must be one of/);
		vi.unstubAllEnvs();
	});
});

describe("database connection options", () => {
	const db = (env: Record<string, string>) =>
		configFrom({ ...base, ...env }).db;

	it("connects with separate options, never a URL", () => {
		expect(
			dbConnectionOptions(
				db({ DB_HOST: "db", DB_BUS_HOST: "direct", DB_BUS_PORT: "5433" }),
			),
		).toEqual({
			host: "db",
			port: 5432,
			database: "tingbok",
			username: "app",
			password: "p@ss:/?#%word",
			ssl: false,
		});
		expect(
			dbConnectionOptions(
				db({ DB_HOST: "db", DB_BUS_HOST: "direct", DB_BUS_PORT: "5433" }),
				"bus",
			),
		).toMatchObject({
			host: "direct",
			port: 5433,
		});
	});

	it("migrates as DB_MIGRATE_USER when set, otherwise as DB_USER", () => {
		expect(dbConnectionOptions(db({}), "migrate")).toMatchObject({
			username: "app",
			password: "p@ss:/?#%word",
		});
		expect(
			dbConnectionOptions(
				db({ DB_MIGRATE_USER: "owner", DB_MIGRATE_PASSWORD: "m" }),
				"migrate",
			),
		).toMatchObject({ host: "localhost", username: "owner", password: "m" });
		expect(
			dbConnectionOptions(
				db({ DB_MIGRATE_USER: "owner", DB_MIGRATE_PASSWORD: "m" }),
			),
		).toMatchObject({ username: "app" });
	});

	it("purges the audit log as DB_AUDIT_PURGE_USER, else the migrator, else DB_USER", () => {
		const migrator = { DB_MIGRATE_USER: "owner", DB_MIGRATE_PASSWORD: "m" };
		const purger = {
			DB_AUDIT_PURGE_USER: "purger",
			DB_AUDIT_PURGE_PASSWORD: "a",
		};
		expect(dbConnectionOptions(db({}), "audit-purge")).toMatchObject({
			username: "app",
		});
		expect(dbConnectionOptions(db(migrator), "audit-purge")).toMatchObject({
			username: "owner",
			password: "m",
		});
		expect(
			dbConnectionOptions(db({ ...migrator, ...purger }), "audit-purge"),
		).toMatchObject({ username: "purger", password: "a" });
		expect(dbConnectionOptions(db(purger), "migrate")).toMatchObject({
			username: "app",
		});
		expect(auditPurgeUser(db({}))).toBe("app");
		expect(auditPurgeUser(db(migrator))).toBe("owner");
		expect(auditPurgeUser(db({ ...migrator, ...purger }))).toBe("purger");
		expect(schemaOwner(db({}))).toBe("app");
		expect(schemaOwner(db({ ...migrator, ...purger }))).toBe("owner");
	});

	it("maps each DB_SSL mode to TLS options", () => {
		expect(tlsOptions(db({ DB_SSL: "off" }))).toBe(false);
		expect(tlsOptions(db({ DB_SSL: "no-verify" }))).toEqual({
			rejectUnauthorized: false,
		});
		expect(tlsOptions(db({ DB_SSL: "verify" }))).toEqual({
			rejectUnauthorized: true,
		});
		expect(tlsOptions(db({ DB_SSL: "verify", DB_SSL_CA: PEM }))).toEqual({
			rejectUnauthorized: true,
			ca: PEM,
		});
	});
});

describe("OIDC settings", () => {
	it("reads the provider, the client and the default scopes", () => {
		const { auth } = configFrom(base);
		expect(auth).toMatchObject({
			issuer: "https://sso.example.org/realms/main",
			clientId: "tingbok",
			scopes: ["openid", "profile", "email", "offline_access"],
		});
		expect(auth.clientSecret.reveal()).toBe("client-secret");
	});

	it("drops a trailing slash from the issuer and splits custom scopes", () => {
		const { auth } = configFrom({
			...base,
			OIDC_ISSUER: "http://localhost:4010/",
			OIDC_SCOPES: " openid  email ",
		});
		expect(auth.issuer).toBe("http://localhost:4010");
		expect(auth.scopes).toEqual(["openid", "email"]);
	});

	it("rejects an issuer that is not an http(s) URL, and scopes without openid", () => {
		for (const issuer of ["sso.example.org", "ftp://x", "https://x/?a=1"]) {
			expect(() => validateEnv({ ...base, OIDC_ISSUER: issuer })).toThrow(
				"OIDC_ISSUER must be an absolute http:// or https:// URL without a query or fragment",
			);
		}
		expect(() => validateEnv({ ...base, OIDC_SCOPES: "profile" })).toThrow(
			"OIDC_SCOPES must include openid",
		);
	});

	it("reads the groups settings with their defaults", () => {
		expect(configFrom(base).auth.groups).toEqual({
			claim: "groups",
			source: "access_token",
			adminGroup: "/tingbok/admins",
			refreshIntervalSeconds: 300,
			maxAgeSeconds: 86_400,
			backgroundRefreshIntervalSeconds: 14_400,
		});
		expect(
			configFrom({
				...base,
				OIDC_GROUPS_CLAIM: "realm_access.roles",
				OIDC_GROUPS_SOURCE: "userinfo",
				GROUPS_REFRESH_INTERVAL_SECONDS: "60",
				GROUPS_MAX_AGE_SECONDS: "60",
			}).auth.groups,
		).toMatchObject({
			claim: "realm_access.roles",
			source: "userinfo",
			refreshIntervalSeconds: 60,
			maxAgeSeconds: 60,
			backgroundRefreshIntervalSeconds: 14_400,
		});
	});

	it("rejects an unknown groups source and intervals that are not whole seconds", () => {
		expect(() =>
			validateEnv({ ...base, OIDC_GROUPS_SOURCE: "cookie" }),
		).toThrow(
			"OIDC_GROUPS_SOURCE must be one of access_token, id_token, userinfo",
		);
		for (const value of ["0", "1.5", "-3", "soon"]) {
			expect(() =>
				validateEnv({ ...base, GROUPS_REFRESH_INTERVAL_SECONDS: value }),
			).toThrow(
				"GROUPS_REFRESH_INTERVAL_SECONDS must be a whole number of seconds (1 or more)",
			);
		}
	});

	it("reads the background refresh interval and rejects values that are not whole seconds", () => {
		expect(
			configFrom({
				...base,
				GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS: "3600",
			}).auth.groups.backgroundRefreshIntervalSeconds,
		).toBe(3600);
		for (const value of ["0", "2.5", "hourly"]) {
			expect(() =>
				validateEnv({
					...base,
					GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS: value,
				}),
			).toThrow(
				"GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS must be a whole number of seconds (1 or more)",
			);
		}
	});

	it("requires the hard maximum to be at least the refresh interval", () => {
		expect(
			problemsOf({
				...base,
				GROUPS_REFRESH_INTERVAL_SECONDS: "600",
				GROUPS_MAX_AGE_SECONDS: "300",
			}),
		).toEqual([
			"GROUPS_MAX_AGE_SECONDS must be at least GROUPS_REFRESH_INTERVAL_SECONDS",
		]);
	});

	it("derives the authentication secret from the settings key", () => {
		const first = configFrom(base).auth.secret.reveal();
		expect(first).toMatch(/^[\w-]{43}$/);
		expect(first).toBe(configFrom(base).auth.secret.reveal());
		expect(first).not.toContain(KEY);
		const other = configFrom({
			...base,
			SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString("base64"),
		});
		expect(other.auth.secret.reveal()).not.toBe(first);
	});
});

describe("stored file settings", () => {
	const local = { ...base };
	const s3 = {
		...base,
		STORAGE_BACKEND: "s3",
		STORAGE_S3_REGION: "eu-central-1",
		STORAGE_S3_BUCKET: "tingbok-files",
		STORAGE_S3_ACCESS_KEY_ID: "AKIA-TEST",
		STORAGE_S3_SECRET_ACCESS_KEY: "s3-secret",
	};

	it("keeps files in the local directory by default, with one-hour and one-day grace periods", () => {
		const config = configFrom(local);
		expect(config.storage.backend).toEqual({
			kind: "local",
			dir: "/srv/tingbok/storage",
		});
		expect(config.storage.pendingGraceSeconds).toBe(3600);
		expect(config.storage.orphanGraceSeconds).toBe(86_400);
	});

	it("requires the local directory, and resolves a relative one from the working directory", () => {
		const withoutDir = { ...base, STORAGE_LOCAL_DIR: undefined };
		expect(problemsOf(withoutDir)).toContain(
			"STORAGE_LOCAL_DIR is required when STORAGE_BACKEND is local",
		);
		expect(
			configFrom({ ...base, STORAGE_LOCAL_DIR: "relative/dir" }).storage
				.backend,
		).toEqual({ kind: "local", dir: resolve("relative/dir") });
	});

	it("derives the link key from the settings key, separately from the authentication secret", () => {
		const config = configFrom(local);
		const linkKey = config.storage.linkKey.reveal();
		expect(linkKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(linkKey).not.toBe(config.auth.secret.reveal());
		expect(linkKey).toBe(configFrom(local).storage.linkKey.reveal());
	});

	it("reads the S3 backend with its settings and a secret", () => {
		const config = configFrom({
			...s3,
			STORAGE_S3_ENDPOINT: "https://s3.example.org",
			STORAGE_S3_FORCE_PATH_STYLE: "1",
		});
		const backend = config.storage.backend;
		expect(backend.kind).toBe("s3");
		expect(backend).toMatchObject({
			endpoint: "https://s3.example.org",
			region: "eu-central-1",
			bucket: "tingbok-files",
			accessKeyId: "AKIA-TEST",
			forcePathStyle: true,
		});
		expect(backend.kind === "s3" && backend.secretAccessKey.reveal()).toBe(
			"s3-secret",
		);
		expect(JSON.stringify(config.storage)).not.toContain("s3-secret");
	});

	it("reads the S3 secret from its _FILE form and leaves the endpoint to AWS when unset", () => {
		const config = configFrom(
			{
				...s3,
				STORAGE_S3_SECRET_ACCESS_KEY: undefined,
				STORAGE_S3_SECRET_ACCESS_KEY_FILE: "/run/s3-key",
			},
			{ "/run/s3-key": "file-secret" },
		);
		expect(config.storage.backend).toMatchObject({
			kind: "s3",
			endpoint: undefined,
		});
		expect(
			config.storage.backend.kind === "s3" &&
				config.storage.backend.secretAccessKey.reveal(),
		).toBe("file-secret");
		expect(config.secretSources.STORAGE_S3_SECRET_ACCESS_KEY).toContain(
			"/run/s3-key",
		);
	});

	it("reports every missing S3 setting and secret at once", () => {
		const problems = problemsOf({
			...base,
			STORAGE_BACKEND: "s3",
		});
		expect(problems).toEqual(
			expect.arrayContaining([
				"STORAGE_S3_REGION is required when STORAGE_BACKEND is s3",
				"STORAGE_S3_BUCKET is required when STORAGE_BACKEND is s3",
				"STORAGE_S3_ACCESS_KEY_ID is required when STORAGE_BACKEND is s3",
				expect.stringContaining(
					"STORAGE_S3_SECRET_ACCESS_KEY is required: set STORAGE_S3_SECRET_ACCESS_KEY or STORAGE_S3_SECRET_ACCESS_KEY_FILE",
				),
			]),
		);
	});

	it("names an invalid secret file without its value", () => {
		const problems = problemsOf(
			{
				...s3,
				STORAGE_S3_SECRET_ACCESS_KEY: undefined,
				STORAGE_S3_SECRET_ACCESS_KEY_FILE: "/run/missing",
			},
			{},
		);
		expect(problems.join("\n")).not.toContain("s3-secret");
		expect(
			problems.some((problem) =>
				problem.includes("STORAGE_S3_SECRET_ACCESS_KEY"),
			),
		).toBe(true);
	});

	it("rejects an unknown backend and an endpoint that is not an http(s) URL", () => {
		expect(() => validateEnv({ ...base, STORAGE_BACKEND: "ftp" })).toThrow(
			ConfigError,
		);
		expect(() =>
			validateEnv({ ...s3, STORAGE_S3_ENDPOINT: "ftp://files.example.org" }),
		).toThrow(/STORAGE_S3_ENDPOINT must be an absolute http/);
	});

	it("rejects grace periods that are not whole seconds", () => {
		expect(() =>
			validateEnv({ ...local, STORAGE_PENDING_GRACE_SECONDS: "0" }),
		).toThrow(/STORAGE_PENDING_GRACE_SECONDS/);
		expect(() =>
			validateEnv({ ...local, STORAGE_ORPHAN_GRACE_SECONDS: "1.5" }),
		).toThrow(/STORAGE_ORPHAN_GRACE_SECONDS/);
	});

	it("reads custom grace periods", () => {
		const config = configFrom({
			...local,
			STORAGE_PENDING_GRACE_SECONDS: "600",
			STORAGE_ORPHAN_GRACE_SECONDS: "7200",
		});
		expect(config.storage.pendingGraceSeconds).toBe(600);
		expect(config.storage.orphanGraceSeconds).toBe(7200);
	});

	it("configures PDF export: two pages at once, 30 seconds, the sandbox on", () => {
		expect(configFrom(local).pdf).toEqual({
			chromiumPath: undefined,
			poolSize: 2,
			timeoutSeconds: 30,
			noSandbox: false,
		});
		expect(
			configFrom({
				...local,
				CHROMIUM_PATH: "/usr/bin/chromium",
				PDF_POOL_SIZE: "4",
				PDF_TIMEOUT_SECONDS: "60",
				PDF_NO_SANDBOX: "1",
			}).pdf,
		).toEqual({
			chromiumPath: "/usr/bin/chromium",
			poolSize: 4,
			timeoutSeconds: 60,
			noSandbox: true,
		});
		expect(() => validateEnv({ ...local, PDF_POOL_SIZE: "0" })).toThrow(
			/PDF_POOL_SIZE/,
		);
		expect(() => validateEnv({ ...local, PDF_TIMEOUT_SECONDS: "x" })).toThrow(
			/PDF_TIMEOUT_SECONDS/,
		);
	});

	it("warns that S3 settings are ignored while the backend is local", () => {
		const config = configFrom({ ...local, STORAGE_S3_BUCKET: "unused" });
		expect(config.warnings).toContain(
			"The STORAGE_S3_* settings are ignored because STORAGE_BACKEND is local",
		);
	});
});

describe("describeSources", () => {
	it("says where every value came from, never what it is", () => {
		const config = configFrom(
			{
				...base,
				DB_PORT: "5433",
				DB_PASSWORD: undefined,
				DB_PASSWORD_FILE: "/pw",
			},
			{ "/pw": "x" },
		);
		const raw = { ...base, DB_PORT: "5433", DB_HOST: " " };
		const rows = describeSources(config, raw);
		expect(
			Object.fromEntries(rows.map((row) => [row.name, row.source])),
		).toEqual({
			APP_VERSION: "unset",
			PLUGIN_DB_IDLE_TIMEOUT_SECONDS: "unset",
			PLUGIN_DB_POOL_MAX: "unset",
			PUBLIC_URL: "environment",
			DB_HOST: "default",
			DB_PORT: "environment",
			DB_NAME: "environment",
			DB_USER: "environment",
			DB_PASSWORD: "secret from /pw (DB_PASSWORD_FILE)",
			DB_MIGRATE_USER: "unset",
			DB_MIGRATE_PASSWORD: "unset",
			DB_AUDIT_PURGE_USER: "unset",
			DB_AUDIT_PURGE_PASSWORD: "unset",
			DB_POOL_MAX: "default",
			DB_SSL: "default",
			DB_SSL_CA: "unset",
			STORAGE_BACKEND: "default",
			STORAGE_LOCAL_DIR: "environment",
			STORAGE_S3_ENDPOINT: "unset",
			STORAGE_S3_REGION: "unset",
			STORAGE_S3_BUCKET: "unset",
			STORAGE_S3_ACCESS_KEY_ID: "unset",
			STORAGE_S3_SECRET_ACCESS_KEY: "unset",
			STORAGE_S3_FORCE_PATH_STYLE: "unset",
			STORAGE_PENDING_GRACE_SECONDS: "default",
			STORAGE_ORPHAN_GRACE_SECONDS: "default",
			CHROMIUM_PATH: "unset",
			PDF_POOL_SIZE: "default",
			PDF_TIMEOUT_SECONDS: "default",
			PDF_FONT_PATH: "unset",
			PDF_NO_SANDBOX: "unset",
			DB_BUS_HOST: "unset",
			DB_BUS_PORT: "unset",
			BUS_HEARTBEAT_INTERVAL_SECONDS: "default",
			BUS_HEARTBEAT_TIMEOUT_SECONDS: "default",
			BUS_QUEUE_USAGE_WARN: "default",
			CALDAV_ALLOW_PRIVATE: "unset",
			PRINTER_ALLOW_PRIVATE: "unset",
			WEBHOOK_ALLOW_PRIVATE: "unset",
			WORKER_ONLY: "unset",
			WORKER_DISABLED: "unset",
			OIDC_ISSUER: "environment",
			OIDC_CLIENT_ID: "environment",
			OIDC_CLIENT_SECRET: "secret from the variable OIDC_CLIENT_SECRET",
			OIDC_SCOPES: "default",
			OIDC_GROUPS_CLAIM: "default",
			OIDC_GROUPS_SOURCE: "default",
			OIDC_ADMIN_GROUP: "environment",
			INSTANCE_ID: "new random name at startup",
			METRICS_TOKEN: "unset",
			SEO_NOINDEX: "unset",
			GROUPS_REFRESH_INTERVAL_SECONDS: "default",
			GROUPS_MAX_AGE_SECONDS: "default",
			GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS: "default",
			AUDIT_RETENTION_DAYS: "unset",
			PLUGIN_UPDATE_CHECK: "unset",
			LOG_LEVEL: "default",
			SETTINGS_ENCRYPTION_KEY:
				"secret from the variable SETTINGS_ENCRYPTION_KEY",
			SECRETS_DIR: "default",
			TZ: "environment",
		});
		expect(JSON.stringify(rows)).not.toContain(KEY);
		expect(JSON.stringify(rows)).not.toContain("client-secret");
	});

	it("reports the system zone and reads the process environment by default", () => {
		const config = {
			...configFrom(base),
			timezone: { zone: "UTC", source: "system" as const },
		};
		expect(describeSources(config).at(-1)).toEqual({
			name: "TZ",
			source: "system default",
		});
	});
});

describe("reportConfigError", () => {
	it("logs the problems as one fatal entry", () => {
		const fatal = vi.fn();
		reportConfigError(new ConfigError(["DB_NAME is required"]), { fatal });
		expect(fatal).toHaveBeenCalledWith(
			{ problems: ["DB_NAME is required"] },
			"Invalid configuration",
		);
	});

	it("logs through the server logger by default", () => {
		const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		reportConfigError(new ConfigError(["DB_NAME is required"]));
		expect(write).toHaveBeenCalledWith(
			expect.stringContaining('"problems":["DB_NAME is required"]'),
		);
	});
});

describe("readSecretFile", () => {
	const dir = mkdtempSync(join(tmpdir(), "tingbok-secret-"));

	it("reads a file, and returns undefined when it does not exist", () => {
		writeFileSync(join(dir, "s"), "value\n");
		expect(readSecretFile(join(dir, "s"))).toBe("value\n");
		expect(readSecretFile(join(dir, "missing"))).toBeUndefined();
	});

	it("throws for any other failure", () => {
		expect(() => readSecretFile(dir)).toThrow(/EISDIR/);
	});
});

describe("isProductionEnv", () => {
	it("is true only for NODE_ENV=production", () => {
		expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
		expect(isProductionEnv({ NODE_ENV: " production\n" })).toBe(true);
		expect(isProductionEnv({ NODE_ENV: "development" })).toBe(false);
		expect(isProductionEnv({})).toBe(false);
		expect(typeof isProductionEnv()).toBe("boolean");
	});
});

describe("plugin environment variables", () => {
	/** A plugin's variables and secret, declared with their schemas as its manifest declares them. */
	const pluginSchemas = [
		{
			plugin: "myorg:budget",
			env: {
				MYORG_LABEL: v.optional(v.string()),
				MYORG_ALLOW_PRIVATE: outboundAllowList,
			},
			secrets: { MYORG_TOKEN: v.pipe(v.string(), v.minLength(4)) },
		},
	];
	const withPlugin = (extra: Record<string, string>) =>
		({ ...validateEnv(base), ...extra }) as unknown as EnvValues;

	it("gives each plugin the values its schemas read, a secret through the secret helper", () => {
		const config = resolveConfig(
			withPlugin({
				MYORG_LABEL: "label",
				MYORG_ALLOW_PRIVATE: "http://budget1",
				MYORG_TOKEN_FILE: "/run/token",
			}),
			{
				timezone: berlin,
				readFile: (path) =>
					path === "/run/token" ? "secret-value" : undefined,
				pluginSchemas,
			},
		);
		expect(config.plugins["myorg:budget"]).toEqual({
			values: {
				MYORG_LABEL: "label",
				MYORG_ALLOW_PRIVATE: parseOutboundPolicy("http://budget1"),
				MYORG_TOKEN: "secret-value",
			},
			policy: parseOutboundPolicy("http://budget1"),
		});
		expect(config.secretSources.MYORG_TOKEN).toContain("/run/token");
	});

	it("gives a plugin without declared variables no entry, and an unset allow-list the empty policy", () => {
		const config = resolveConfig(withPlugin({}), {
			timezone: berlin,
			readFile: noFiles,
			pluginSchemas: [
				{ plugin: "myorg:none", env: {}, secrets: {} },
				{
					plugin: "myorg:budget",
					env: { MYORG_ALLOW_PRIVATE: outboundAllowList },
					secrets: {},
				},
			],
		});
		expect(config.plugins["myorg:none"]).toBeUndefined();
		expect(config.plugins["myorg:budget"]?.policy).toEqual(NO_OUTBOUND_POLICY);
	});

	it("checks each value with the plugin's schema and names the variable in every problem", () => {
		let problems: string[] = [];
		try {
			resolveConfig(
				withPlugin({
					MYORG_TOKEN_FILE: "/run/token",
					MYORG_ALLOW_PRIVATE: "host/path",
				}),
				{
					timezone: berlin,
					readFile: (path) => (path === "/run/token" ? "abc" : undefined),
					pluginSchemas,
				},
			);
		} catch (error) {
			expect(error).toBeInstanceOf(ConfigError);
			problems = (error as ConfigError).problems;
		}
		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^MYORG_ALLOW_PRIVATE: "host\/path" is not/);
		expect(problems[1]).toMatch(/^MYORG_TOKEN: /);
		expect(problems[1]).not.toContain("abc");
	});

	it("reports a required variable that is not set", () => {
		expect(() =>
			resolveConfig(withPlugin({}), {
				timezone: berlin,
				readFile: noFiles,
				pluginSchemas: [
					{
						plugin: "myorg:budget",
						env: { MYORG_REQUIRED: v.string() },
						secrets: {},
					},
				],
			}),
		).toThrow("MYORG_REQUIRED:");
	});
});
