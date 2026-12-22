import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
import { uuidv7 } from "./db/uuid.ts";
import {
	isOutboundAllowList,
	NO_OUTBOUND_POLICY,
	type OutboundPolicy,
	parseOutboundPolicy,
} from "./http/outbound-policy.ts";

/*
 * The validated configuration. This module is the only place that reads the environment
 * (`$app/env/private` in the app, `process.env` in the command-line entries); every other module
 * receives what it needs from here. Secrets are wrapped in `Secret`, which never prints its value.
 */

export type DbSsl = "verify" | "no-verify" | "off";

export const SECRET_NAMES = [
	"DB_PASSWORD",
	"DB_MIGRATE_PASSWORD",
	"DB_AUDIT_PURGE_PASSWORD",
	"DB_SSL_CA",
	"SETTINGS_ENCRYPTION_KEY",
	"OIDC_CLIENT_SECRET",
	"STORAGE_S3_SECRET_ACCESS_KEY",
	"METRICS_TOKEN",
] as const;
/** A secret the host reads (`SECRET_NAMES`) or a plugin declares as a secret (`manifest.env`). */
export type SecretName = string;

/** A plugin's environment: its declared values (the schemas' outputs) and its outgoing allow-list (see `Config.plugins`). */
export type PluginEnvConfig = {
	values: Readonly<Record<string, unknown>>;
	policy: OutboundPolicy;
};

/** The environment a plugin declares in its manifest: its variables and its secrets, each with its schema. */
export type PluginEnvSchemas = {
	plugin: string;
	env: Readonly<Record<string, v.GenericSchema>>;
	secrets: Readonly<Record<string, v.GenericSchema>>;
};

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
	migrator: DbLogin | undefined;
	/**
	 * The login that purges old audit entries, when it differs from the migrating login (otherwise
	 * that one purges). Only this login may delete audit entries.
	 */
	auditPurger: DbLogin | undefined;
};

/** A database login other than `DB_USER`. */
export type DbLogin = { user: string; password: Secret };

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
	/** Seconds between the background refreshes of every signed-in user's groups. */
	backgroundRefreshIntervalSeconds: number;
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

/**
 * What the instance runs: HTTP and job workers (`all`), job workers only (`only`) or HTTP only,
 * still enqueueing jobs (`disabled`). See #lib/server/jobs/.
 */
export type WorkerMode = "all" | "only" | "disabled";

/** The S3-compatible backend of stored files (#lib/server/storage/). */
export type S3StorageConfig = {
	kind: "s3";
	/** The server's URL; undefined for AWS. */
	endpoint: string | undefined;
	region: string;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: Secret;
	forcePathStyle: boolean;
};

/** Where stored files are kept: a directory on a volume every instance mounts, or S3. */
export type StorageBackendConfig =
	{ kind: "local"; dir: string } | S3StorageConfig;

/** Stored files (ADR 0026). */
export type StorageConfig = {
	backend: StorageBackendConfig;
	/** Signs the links to local files, derived from the settings key. */
	linkKey: Secret;
	/** Seconds after which a `pending` upload is abandoned. */
	pendingGraceSeconds: number;
	/** Seconds after which an object that no row names is removed. */
	orphanGraceSeconds: number;
};

/** PDF export (#lib/server/pdf/). */
export type PdfConfig = {
	/** The Chromium binary; undefined lets Playwright look for the one it installed. */
	chromiumPath: string | undefined;
	/** How many PDFs one instance renders at the same time. */
	poolSize: number;
	/** Seconds after which a PDF that is not finished is abandoned. */
	timeoutSeconds: number;
	/** Whether Chromium starts with `--no-sandbox` (the container image). */
	noSandbox: boolean;
	/** A font file that replaces the bundled font in every PDF; undefined uses the bundled font. */
	fontPath: string | undefined;
};

/** The update check of pinned plugins (#lib/plugin-runtime/update-check.ts). */
export type PluginUpdatesConfig = {
	/** Whether the daily check runs and the admin overview shows its results. Off by default. */
	enabled: boolean;
};

/** The audit log (#lib/server/audit/). */
export type AuditConfig = {
	/** Entries older than this many days may be purged; undefined keeps them until purged by hand. */
	retentionDays: number | undefined;
};

/** The bus between instances (#lib/server/bus/). */
export type BusConfig = {
	/** Seconds between heartbeats through the bus connection. */
	heartbeatIntervalSeconds: number;
	/** Seconds without a returning heartbeat after which the connection counts as dead. */
	heartbeatTimeoutSeconds: number;
	/** The notification queue's usage (0 to 1) from which the bus is degraded. */
	queueUsageWarn: number;
};

/** The connection pools of the plugins (#lib/plugin-runtime/db.ts), one per plugin and instance. */
export type PluginDbConfig = {
	/** The most connections a plugin's pool opens. */
	poolMax: number;
	/** Seconds an idle connection of a plugin's pool stays open. */
	idleTimeoutSeconds: number;
};

export type Config = {
	publicUrl: string;
	appVersion: string | undefined;
	/** The name of this process in the logs (`INSTANCE_ID`, or a new random one per start). */
	instanceId: string;
	/** The bearer token of `/metrics`; undefined when the endpoint is off. */
	metricsToken: Secret | undefined;
	timezone: InstanceZone;
	db: DbConfig;
	pluginDb: PluginDbConfig;
	bus: BusConfig;
	auth: AuthConfig;
	audit: AuditConfig;
	pluginUpdates: PluginUpdatesConfig;
	storage: StorageConfig;
	pdf: PdfConfig;
	workers: { mode: WorkerMode };
	/** The lowest level that is logged. */
	logLevel: LogLevel;
	/** `SEO_NOINDEX`: the instance default for search engines; undefined while unset (indexable). */
	seoNoindex: boolean | undefined;
	/** `WEBHOOK_ALLOW_PRIVATE`: the outgoing allow-list of webhook targets (§12.3, ADR 0067). */
	webhooks: { policy: OutboundPolicy };
	/**
	 * The environment of each plugin that declares variables (`manifest.env`), by plugin id: the values, and the
	 * outgoing allow-list (ADR 0067) of its `outbound` variable, which `ctx.http` applies. A plugin without one
	 * gets the empty policy: no private address and no plain HTTP.
	 */
	plugins: Readonly<Record<string, PluginEnvConfig>>;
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
	/** The name of a process whose `INSTANCE_ID` is unset. */
	newInstanceId?: () => string;
	/** The environment the loaded plugins declare (their manifests); the schemas check their values. */
	pluginSchemas: readonly PluginEnvSchemas[];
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
export function resolveConfig(values: EnvValues, io: Io): Config {
	const problems: string[] = [];
	const warnings: string[] = [];
	if (values.WORKER_ONLY && values.WORKER_DISABLED) {
		problems.push("WORKER_ONLY and WORKER_DISABLED cannot both be set");
	}
	const workerMode: WorkerMode = values.WORKER_ONLY
		? "only"
		: values.WORKER_DISABLED
			? "disabled"
			: "all";
	const sources = {} as Record<SecretName, string>;
	// The declared plugin variables are not in `EnvValues`' static keys, so they are read by name.
	const raw = values as unknown as Record<string, string | undefined>;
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
				{ value: raw[name], file: raw[`${name}_FILE`] },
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

	const login = (
		userName: "DB_MIGRATE_USER" | "DB_AUDIT_PURGE_USER",
		passwordName: "DB_MIGRATE_PASSWORD" | "DB_AUDIT_PURGE_PASSWORD",
	): DbLogin | undefined => {
		const user = values[userName];
		const value = secret(passwordName);
		if (sources[passwordName] === "invalid") return undefined;
		if (user !== undefined && value === undefined) {
			problems.push(
				`${missingSecret(passwordName, values.SECRETS_DIR)} when ${userName} is set`,
			);
		} else if (user === undefined && value !== undefined) {
			problems.push(`${userName} is required when ${passwordName} is set`);
		}
		return user === undefined || value === undefined
			? undefined
			: { user, password: new Secret(value) };
	};
	const migrator = login("DB_MIGRATE_USER", "DB_MIGRATE_PASSWORD");
	const auditPurger = login("DB_AUDIT_PURGE_USER", "DB_AUDIT_PURGE_PASSWORD");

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

	const s3Secret = secret("STORAGE_S3_SECRET_ACCESS_KEY");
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

	const metricsToken = secret("METRICS_TOKEN");

	const backend = storageBackend(values, s3Secret, sources, problems, warnings);

	if (values.GROUPS_MAX_AGE_SECONDS < values.GROUPS_REFRESH_INTERVAL_SECONDS) {
		problems.push(
			"GROUPS_MAX_AGE_SECONDS must be at least GROUPS_REFRESH_INTERVAL_SECONDS",
		);
	}

	if (
		values.BUS_HEARTBEAT_TIMEOUT_SECONDS <=
		values.BUS_HEARTBEAT_INTERVAL_SECONDS
	) {
		problems.push(
			"BUS_HEARTBEAT_TIMEOUT_SECONDS must be greater than BUS_HEARTBEAT_INTERVAL_SECONDS",
		);
	}

	if (values.DB_SSL === "off" && !LOOPBACK.test(values.DB_HOST)) {
		warnings.push(
			`DB_SSL is "off" for the non-local database host ${values.DB_HOST}: the connection is not encrypted`,
		);
	}

	const plugins = pluginConfigs(values, secret, problems, io.pluginSchemas);

	if (problems.length > 0) throw new ConfigError(problems);

	return {
		publicUrl: values.PUBLIC_URL!,
		appVersion: values.APP_VERSION,
		instanceId: values.INSTANCE_ID ?? (io.newInstanceId ?? uuidv7)(),
		metricsToken:
			metricsToken === undefined ? undefined : new Secret(metricsToken),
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
			migrator,
			auditPurger,
		},
		pluginDb: {
			poolMax: values.PLUGIN_DB_POOL_MAX,
			idleTimeoutSeconds: values.PLUGIN_DB_IDLE_TIMEOUT_SECONDS,
		},
		bus: {
			heartbeatIntervalSeconds: values.BUS_HEARTBEAT_INTERVAL_SECONDS,
			heartbeatTimeoutSeconds: values.BUS_HEARTBEAT_TIMEOUT_SECONDS,
			queueUsageWarn: values.BUS_QUEUE_USAGE_WARN,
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
				backgroundRefreshIntervalSeconds:
					values.GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS,
			},
		},
		audit: { retentionDays: values.AUDIT_RETENTION_DAYS },
		pluginUpdates: { enabled: values.PLUGIN_UPDATE_CHECK },
		storage: {
			backend: backend!,
			linkKey: new Secret(deriveKeyText(key!, "tingbok/storage-links")),
			pendingGraceSeconds: values.STORAGE_PENDING_GRACE_SECONDS,
			orphanGraceSeconds: values.STORAGE_ORPHAN_GRACE_SECONDS,
		},
		pdf: {
			chromiumPath: values.CHROMIUM_PATH,
			poolSize: values.PDF_POOL_SIZE,
			timeoutSeconds: values.PDF_TIMEOUT_SECONDS,
			noSandbox: values.PDF_NO_SANDBOX,
			fontPath: values.PDF_FONT_PATH,
		},
		workers: { mode: workerMode },
		logLevel: values.LOG_LEVEL,
		seoNoindex: values.SEO_NOINDEX,
		webhooks: { policy: parseOutboundPolicy(values.WEBHOOK_ALLOW_PRIVATE) },
		plugins,
		settingsEncryptionKey: new Secret(key!),
		secretSources: sources,
		warnings,
	};
}

/**
 * The values of every plugin's declared variables and secrets: each is read (a secret through the secret helper,
 * as the host's own secrets are) and checked by the plugin's schema. The output is the plugin's value; an outbound
 * allow-list's output is its policy. An invalid value is a problem, named by its variable.
 */
function pluginConfigs(
	values: EnvValues,
	secret: (name: SecretName) => string | undefined,
	problems: string[],
	plugins: readonly PluginEnvSchemas[],
): Record<string, PluginEnvConfig> {
	const raw = values as unknown as Record<string, string | undefined>;
	const configs: Record<string, PluginEnvConfig> = {};
	for (const { plugin, env, secrets } of plugins) {
		const config: { values: Record<string, unknown>; policy: OutboundPolicy } =
			{
				values: {},
				policy: NO_OUTBOUND_POLICY,
			};
		const check = (
			name: string,
			schema: v.GenericSchema,
			value: string | undefined,
		) => {
			const result = v.safeParse(schema, value);
			if (!result.success) {
				for (const issue of result.issues)
					problems.push(`${name}: ${issue.message}`);
				return;
			}
			config.values[name] = result.output;
			if (isOutboundAllowList(schema))
				config.policy = result.output as OutboundPolicy;
		};
		for (const [name, schema] of Object.entries(env))
			check(name, schema, raw[name]);
		for (const [name, schema] of Object.entries(secrets))
			check(name, schema, secret(name));
		if (Object.keys(config.values).length > 0) configs[plugin] = config;
	}
	return configs;
}

/**
 * The backend of stored files. `local` needs an absolute directory; `s3` needs its region, bucket,
 * access key and secret. Problems are collected, never thrown here.
 */
function storageBackend(
	values: EnvValues,
	s3Secret: string | undefined,
	sources: Record<SecretName, string>,
	problems: string[],
	warnings: string[],
): StorageBackendConfig | undefined {
	if (values.STORAGE_BACKEND === "s3") {
		const required = [
			["STORAGE_S3_REGION", values.STORAGE_S3_REGION],
			["STORAGE_S3_BUCKET", values.STORAGE_S3_BUCKET],
			["STORAGE_S3_ACCESS_KEY_ID", values.STORAGE_S3_ACCESS_KEY_ID],
		] as const;
		for (const [name, value] of required) {
			if (value === undefined) {
				problems.push(`${name} is required when STORAGE_BACKEND is s3`);
			}
		}
		if (
			s3Secret === undefined &&
			sources.STORAGE_S3_SECRET_ACCESS_KEY !== "invalid"
		) {
			problems.push(
				`${missingSecret("STORAGE_S3_SECRET_ACCESS_KEY", values.SECRETS_DIR)} when STORAGE_BACKEND is s3`,
			);
		}
		if (
			required.some(([, value]) => value === undefined) ||
			s3Secret === undefined
		) {
			return undefined;
		}
		return {
			kind: "s3",
			endpoint: values.STORAGE_S3_ENDPOINT,
			region: values.STORAGE_S3_REGION!,
			bucket: values.STORAGE_S3_BUCKET!,
			accessKeyId: values.STORAGE_S3_ACCESS_KEY_ID!,
			secretAccessKey: new Secret(s3Secret),
			forcePathStyle: values.STORAGE_S3_FORCE_PATH_STYLE,
		};
	}
	if (
		values.STORAGE_S3_BUCKET !== undefined ||
		values.STORAGE_S3_ENDPOINT !== undefined
	) {
		warnings.push(
			"The STORAGE_S3_* settings are ignored because STORAGE_BACKEND is local",
		);
	}
	if (values.STORAGE_LOCAL_DIR === undefined) {
		problems.push(
			"STORAGE_LOCAL_DIR is required when STORAGE_BACKEND is local",
		);
		return undefined;
	}
	return { kind: "local", dir: resolve(values.STORAGE_LOCAL_DIR) };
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
 * `audit-purge`: the audit purge login (DB_AUDIT_PURGE_USER when set, otherwise the migrator login).
 */
export function dbConnectionOptions(
	db: DbConfig,
	purpose: "pool" | "bus" | "migrate" | "audit-purge" = "pool",
): DbConnectionOptions {
	const target = purpose === "bus" ? db.bus : db;
	const login =
		(purpose === "audit-purge" && db.auditPurger) ||
		((purpose === "migrate" || purpose === "audit-purge") && db.migrator) ||
		db;
	return {
		host: target.host,
		port: target.port,
		database: db.database,
		username: login.user,
		password: login.password.reveal(),
		ssl: tlsOptions(db),
	};
}

/** The login that may purge the audit log: DB_AUDIT_PURGE_USER, else DB_MIGRATE_USER, else DB_USER. */
export function auditPurgeUser(db: DbConfig): string {
	return (db.auditPurger ?? db.migrator ?? db).user;
}

/** The login that owns the schema and migrates: DB_MIGRATE_USER, else DB_USER. */
export function schemaOwner(db: DbConfig): string {
	return (db.migrator ?? db).user;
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
		} else if (name === "INSTANCE_ID") {
			rows.push({ name, source: "new random name at startup" });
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
	"BUS_HEARTBEAT_INTERVAL_SECONDS",
	"BUS_HEARTBEAT_TIMEOUT_SECONDS",
	"BUS_QUEUE_USAGE_WARN",
	"OIDC_SCOPES",
	"OIDC_GROUPS_CLAIM",
	"OIDC_GROUPS_SOURCE",
	"GROUPS_REFRESH_INTERVAL_SECONDS",
	"GROUPS_MAX_AGE_SECONDS",
	"GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS",
	"STORAGE_BACKEND",
	"STORAGE_PENDING_GRACE_SECONDS",
	"STORAGE_ORPHAN_GRACE_SECONDS",
	"PDF_POOL_SIZE",
	"PDF_TIMEOUT_SECONDS",
	"LOG_LEVEL",
	"SECRETS_DIR",
]);

/** Whether `NODE_ENV` says production. Development-only tools (`npm run seed`) refuse to run then. */
export function isProductionEnv(
	env: Record<string, string | undefined> = process.env,
): boolean {
	return env.NODE_ENV?.trim() === "production";
}
