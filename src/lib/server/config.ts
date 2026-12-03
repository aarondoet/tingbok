import { readFileSync } from "node:fs";
import type { ConnectionOptions } from "node:tls";
import * as v from "valibot";
import {
	type EnvValues,
	type GROUPS_SOURCES,
	type LOG_LEVELS,
	variables,
} from "../../env.ts";
import { type InstanceZone, resolveInstanceZone } from "#lib/time/timezone.ts";
import { type Logger, logger } from "./log.ts";
import {
	type ReadSecretFile,
	resolveSecret,
	Secret,
	SecretError,
	type SecretSource,
} from "./config/secret.ts";
import { deriveKeyText } from "./config/derive.ts";

/*
 * The validated configuration. This module is the only place that reads the environment
 * (`$app/env/private` in the app, `process.env` in the command-line entries); every other module
 * receives what it needs from here. Secrets are wrapped in `Secret`, which never prints its value.
 */

export type DbSsl = "verify" | "no-verify" | "off";

export const SECRET_NAMES = [
	"DB_PASSWORD",
	"DB_MIGRATE_PASSWORD",
	"DB_SSL_CA",
	"SETTINGS_ENCRYPTION_KEY",
	"OIDC_CLIENT_SECRET",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

export type DbConfig = {
	host: string;
	port: number;
	database: string;
	user: string;
	password: Secret;
	ssl: DbSsl;
	/** A PEM with the CA(s) that sign the server certificate, for `ssl: "verify"`. */
	ca: Secret | undefined;
	/** The bus connection's own host and port (a pooler in front of the pool must be bypassed). */
	bus: { host: string; port: number };
	/** The most connections the instance's pool opens. */
	poolMax: number;
	/** The login that runs migrations, when it differs from `user` (otherwise `user` migrates). */
	migrator: { user: string; password: Secret } | undefined;
};

export type LogLevel = (typeof LOG_LEVELS)[number];

/** Where the groups claim is read: the access token, the ID token or the userinfo response. */
export type GroupsSource = (typeof GROUPS_SOURCES)[number];

/** The user's groups from the provider's claim (#lib/server/auth/groups.ts). */
export type GroupsConfig = {
	/** The claim's name, or a dotted path into nested claims. */
	claim: string;
	source: GroupsSource;
	/** The group whose members are admins, verbatim. */
	adminGroup: string;
	/** Seconds after which a request refreshes the groups at the provider. */
	refreshIntervalSeconds: number;
	/** Seconds after the last successful sync after which the session ends (provider down). */
	maxAgeSeconds: number;
};

/** Sign-in through the OpenID Connect provider (better-auth). */
export type AuthConfig = {
	/** The provider's issuer URL, without a trailing slash. */
	issuer: string;
	clientId: string;
	clientSecret: Secret;
	scopes: string[];
	/** better-auth's secret (cookie signatures, encrypted OAuth tokens), derived from the settings key. */
	secret: Secret;
	groups: GroupsConfig;
};

export type Config = {
	publicUrl: string;
	appVersion: string | undefined;
	timezone: InstanceZone;
	db: DbConfig;
	auth: AuthConfig;
	/** The lowest level that is logged. */
	logLevel: LogLevel;
	/** The 32-byte AES-256-GCM key for secrets stored in settings. */
	settingsEncryptionKey: Secret<Uint8Array>;
	/** Where each secret came from, for `config:check` (never the value). */
	secretSources: Record<SecretName, string>;
	/** Startup warnings (unsafe but allowed settings). */
	warnings: string[];
};

export class ConfigError extends Error {
	constructor(readonly problems: string[]) {
		super(
			`Invalid configuration:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
		);
		this.name = "ConfigError";
	}
}

/**
 * Logs an invalid configuration as one fatal entry that lists every problem, so an operator can
 * read all of them in the container log. Problems never contain secret values.
 */
export function reportConfigError(
	error: ConfigError,
	log: Pick<Logger, "fatal"> = logger,
): void {
	log.fatal({ problems: error.problems }, "Invalid configuration");
}

type Io = {
	/** Resolves the instance zone (#lib/time/timezone.ts reads `TZ` from the process). */
	timezone?: () => InstanceZone;
	readFile?: ReadSecretFile;
};

/** Reads a file, or returns undefined when it does not exist. */
export const readSecretFile: ReadSecretFile = (path) => {
	try {
		return readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
};

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|::1|\[::1\])$/i;

/**
 * Builds the configuration from validated variable values (the output of the `src/env.ts`
 * schemas). Collects every problem before failing, so one start reports all of them.
 */
export function resolveConfig(values: EnvValues, io: Io = {}): Config {
	const problems: string[] = [];
	const warnings: string[] = [];
	const sources = {} as Record<SecretName, string>;
	const readFile = io.readFile ?? readSecretFile;

	for (const name of [
		"PUBLIC_URL",
		"DB_NAME",
		"DB_USER",
		"OIDC_ISSUER",
		"OIDC_CLIENT_ID",
		"OIDC_ADMIN_GROUP",
	] as const) {
		if (values[name] === undefined) problems.push(`${name} is required`);
	}

	const secret = (name: SecretName) => {
		try {
			const resolved = resolveSecret(
				name,
				{ value: values[name], file: values[`${name}_FILE`] },
				values.SECRETS_DIR,
				readFile,
			);
			sources[name] = describeSecretSource(resolved.source);
			return resolved.value;
		} catch (error) {
			// resolveSecret throws only SecretError (with no secret content in its message).
			problems.push((error as SecretError).message);
			sources[name] = "invalid";
			return undefined;
		}
	};

	let timezone: InstanceZone = { zone: "UTC", source: "system" };
	try {
		timezone = (io.timezone ?? resolveInstanceZone)();
	} catch (error) {
		problems.push((error as Error).message);
	}

	const password = secret("DB_PASSWORD");
	if (password === undefined && sources.DB_PASSWORD !== "invalid") {
		problems.push(missingSecret("DB_PASSWORD", values.SECRETS_DIR));
	}

	const migratePassword = secret("DB_MIGRATE_PASSWORD");
	if (sources.DB_MIGRATE_PASSWORD !== "invalid") {
		if (values.DB_MIGRATE_USER !== undefined && migratePassword === undefined) {
			problems.push(
				`${missingSecret("DB_MIGRATE_PASSWORD", values.SECRETS_DIR)} when DB_MIGRATE_USER is set`,
			);
		} else if (
			values.DB_MIGRATE_USER === undefined &&
			migratePassword !== undefined
		) {
			problems.push(
				"DB_MIGRATE_USER is required when DB_MIGRATE_PASSWORD is set",
			);
		}
	}

	const ca = secret("DB_SSL_CA");
	if (ca !== undefined) {
		if (!ca.includes("-----BEGIN CERTIFICATE-----")) {
			problems.push(
				"DB_SSL_CA must be a PEM certificate (-----BEGIN CERTIFICATE-----)",
			);
		} else if (values.DB_SSL !== "verify") {
			warnings.push(
				`DB_SSL_CA is ignored because DB_SSL is "${values.DB_SSL}"`,
			);
		}
	}

	const rawKey = secret("SETTINGS_ENCRYPTION_KEY");
	let key: Uint8Array | undefined;
	if (rawKey === undefined) {
		if (sources.SETTINGS_ENCRYPTION_KEY !== "invalid") {
			problems.push(
				missingSecret("SETTINGS_ENCRYPTION_KEY", values.SECRETS_DIR),
			);
		}
	} else {
		key = decodeKey(rawKey);
		if (!key) {
			problems.push(
				"SETTINGS_ENCRYPTION_KEY must be the base64 encoding of exactly 32 bytes (generate one with `openssl rand -base64 32`)",
			);
		}
	}

	const clientSecret = secret("OIDC_CLIENT_SECRET");
	if (clientSecret === undefined && sources.OIDC_CLIENT_SECRET !== "invalid") {
		problems.push(missingSecret("OIDC_CLIENT_SECRET", values.SECRETS_DIR));
	}

	if (values.GROUPS_MAX_AGE_SECONDS < values.GROUPS_REFRESH_INTERVAL_SECONDS) {
		problems.push(
			"GROUPS_MAX_AGE_SECONDS must be at least GROUPS_REFRESH_INTERVAL_SECONDS",
		);
	}

	if (values.DB_SSL === "off" && !LOOPBACK.test(values.DB_HOST)) {
		warnings.push(
			`DB_SSL is "off" for the non-local database host ${values.DB_HOST}: the connection is not encrypted`,
		);
	}

	if (problems.length > 0) throw new ConfigError(problems);

	return {
		publicUrl: values.PUBLIC_URL!,
		appVersion: values.APP_VERSION,
		timezone,
		db: {
			host: values.DB_HOST,
			port: values.DB_PORT,
			database: values.DB_NAME!,
			user: values.DB_USER!,
			password: new Secret(password!),
			ssl: values.DB_SSL,
			ca: ca === undefined ? undefined : new Secret(ca),
			bus: {
				host: values.DB_BUS_HOST ?? values.DB_HOST,
				port: values.DB_BUS_PORT ?? values.DB_PORT,
			},
			poolMax: values.DB_POOL_MAX,
			migrator:
				values.DB_MIGRATE_USER === undefined
					? undefined
					: {
							user: values.DB_MIGRATE_USER,
							password: new Secret(migratePassword!),
						},
		},
		auth: {
			issuer: values.OIDC_ISSUER!,
			clientId: values.OIDC_CLIENT_ID!,
			clientSecret: new Secret(clientSecret!),
			scopes: values.OIDC_SCOPES,
			secret: new Secret(deriveKeyText(key!, "tingbok/auth-secret")),
			groups: {
				claim: values.OIDC_GROUPS_CLAIM,
				source: values.OIDC_GROUPS_SOURCE,
				adminGroup: values.OIDC_ADMIN_GROUP!,
				refreshIntervalSeconds: values.GROUPS_REFRESH_INTERVAL_SECONDS,
				maxAgeSeconds: values.GROUPS_MAX_AGE_SECONDS,
			},
		},
		logLevel: values.LOG_LEVEL,
		settingsEncryptionKey: new Secret(key!),
		secretSources: sources,
		warnings,
	};
}

function missingSecret(name: string, secretsDir: string): string {
	return `${name} is required: set ${name} or ${name}_FILE, or provide ${secretsDir}/${name.toLowerCase()}`;
}

function describeSecretSource(source: SecretSource): string {
	switch (source.kind) {
		case "env":
			return `secret from the variable ${source.variable}`;
		case "file":
			return `secret from ${source.path} (${source.variable})`;
		case "secrets-dir":
			return `secret from ${source.path}`;
		case "unset":
			return "unset";
	}
}

function decodeKey(text: string): Uint8Array | undefined {
	if (!/^[A-Za-z0-9+/]{43}=$/.test(text)) return undefined;
	return Uint8Array.from(Buffer.from(text, "base64"));
}

/**
 * Validates variables with the `src/env.ts` schemas, as SvelteKit does when the app starts.
 * Used by the command-line entries (`config:check`, `migrate`), which run outside SvelteKit.
 */
export function validateEnv(
	source: Record<string, string | undefined> = process.env,
): EnvValues {
	const problems: string[] = [];
	const values: Record<string, unknown> = {};
	for (const [name, { schema }] of Object.entries(variables)) {
		const result = v.safeParse(schema as v.GenericSchema, source[name]);
		if (result.success) values[name] = result.output;
		else
			problems.push(...result.issues.map((issue) => issueMessage(name, issue)));
	}
	if (problems.length > 0) throw new ConfigError(problems);
	return values as EnvValues;
}

function issueMessage(name: string, issue: v.BaseIssue<unknown>): string {
	return issue.message.startsWith(name)
		? issue.message
		: `${name}: ${issue.message}`;
}

/** postgres.js connection options for the pool or the bus connection. Never a URL. */
export type DbConnectionOptions = {
	host: string;
	port: number;
	database: string;
	username: string;
	password: string;
	ssl: false | ConnectionOptions;
};

/**
 * `pool`: the app's pool (DB_USER). `bus`: the bus connection (DB_USER on the bus host and port).
 * `migrate`: the migrator login (DB_MIGRATE_USER when set, otherwise DB_USER).
 */
export function dbConnectionOptions(
	db: DbConfig,
	purpose: "pool" | "bus" | "migrate" = "pool",
): DbConnectionOptions {
	const target = purpose === "bus" ? db.bus : db;
	const login = (purpose === "migrate" && db.migrator) || db;
	return {
		host: target.host,
		port: target.port,
		database: db.database,
		username: login.user,
		password: login.password.reveal(),
		ssl: tlsOptions(db),
	};
}

/**
 * `verify`: TLS with the certificate chain and host name verified (against `DB_SSL_CA` when set,
 * otherwise the system CAs). `no-verify`: TLS without verifying the certificate. `off`: no TLS.
 */
export function tlsOptions(db: DbConfig): false | ConnectionOptions {
	switch (db.ssl) {
		case "off":
			return false;
		case "no-verify":
			return { rejectUnauthorized: false };
		case "verify":
			return {
				rejectUnauthorized: true,
				...(db.ca ? { ca: db.ca.reveal() } : {}),
			};
	}
}

/** One line of `config:check`: a variable and where its value came from, never the value. */
export type SourceRow = { name: string; source: string };

/**
 * Describes where every variable's value came from: the environment, a default, a secret file,
 * or nowhere. Used by `config:check`.
 */
export function describeSources(
	config: Config,
	raw: Record<string, string | undefined> = process.env,
): SourceRow[] {
	const rows: SourceRow[] = [];
	for (const name of Object.keys(variables)) {
		if (name.endsWith("_FILE")) continue;
		const secretSource = config.secretSources[name as SecretName];
		if (secretSource !== undefined) {
			rows.push({ name, source: secretSource });
		} else if (raw[name]?.trim()) {
			rows.push({ name, source: "environment" });
		} else {
			rows.push({ name, source: DEFAULTS.has(name) ? "default" : "unset" });
		}
	}
	rows.push({
		name: "TZ",
		source: config.timezone.source === "TZ" ? "environment" : "system default",
	});
	return rows;
}

const DEFAULTS = new Set([
	"DB_HOST",
	"DB_PORT",
	"DB_SSL",
	"DB_POOL_MAX",
	"OIDC_SCOPES",
	"OIDC_GROUPS_CLAIM",
	"OIDC_GROUPS_SOURCE",
	"GROUPS_REFRESH_INTERVAL_SECONDS",
	"GROUPS_MAX_AGE_SECONDS",
	"LOG_LEVEL",
	"SECRETS_DIR",
]);

/** Whether `NODE_ENV` says production. Development-only tools (`npm run seed`) refuse to run then. */
export function isProductionEnv(
	env: Record<string, string | undefined> = process.env,
): boolean {
	return env.NODE_ENV?.trim() === "production";
}
