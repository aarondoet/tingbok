import { defineEnvVars } from "@sveltejs/kit/env";
import * as v from "valibot";
import { pluginEnv } from "#lib/plugin-runtime/generated/plugin-env.ts";
import { readOutboundPolicy } from "#lib/server/http/outbound-policy.ts";

/*
 * Every environment variable the app reads, with its format and default. SvelteKit validates
 * these when the app starts, and also against the build environment when it analyses the build,
 * so nothing here may be required: required variables, secrets (a value, a `_FILE` or a file in
 * SECRETS_DIR), TLS options and warnings are checked by #lib/server/config.ts at startup, which is
 * the only module that hands configuration to the app.
 * Unset and empty values both count as "not set".
 * `TZ` is not declared here: it is read by #lib/time/timezone.ts alone.
 * `DATABASE_URL` is deliberately not supported and never read.
 */

/** A trimmed value, or undefined when unset or empty. */
const text = v.pipe(
	v.optional(v.string()),
	v.transform((value) => value?.trim() || undefined),
);

/** A secret's value or `_FILE` path: never trimmed, undefined when unset or empty. */
const secret = {
	schema: v.pipe(
		v.optional(v.string()),
		v.transform((value) => (value?.trim() ? value : undefined)),
	),
};

/** A switch: `1` or `true` is on, `0` or `false` is off, unset is off. */
const flag = (name: string) =>
	v.pipe(
		text,
		v.union(
			[v.undefined(), v.picklist(["0", "1", "false", "true"])],
			`${name} must be 1 or 0`,
		),
		v.transform((value) => value === "1" || value === "true"),
	);

/**
 * An outgoing allow-list (ADR 0067): unset, `*`, or a comma-separated list of hosts. Every invalid entry is
 * reported under the variable's name.
 */
const outboundList = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			for (const problem of readOutboundPolicy(dataset.value).problems) {
				addIssue({ message: `${name}: ${problem}` });
			}
		}),
	);

const port = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			const value = Number(dataset.value);
			if (!/^\d+$/.test(dataset.value) || value < 1 || value > 65535) {
				addIssue({ message: `${name} must be a port number (1-65535)` });
			}
		}),
		v.transform((value) => (value === undefined ? undefined : Number(value))),
	);

const poolSize = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			const value = Number(dataset.value);
			if (!/^\d+$/.test(dataset.value) || value < 1 || value > 100) {
				addIssue({ message: `${name} must be a whole number from 1 to 100` });
			}
		}),
		v.transform((value) => (value === undefined ? undefined : Number(value))),
	);

const instanceId = v.pipe(
	text,
	v.rawCheck(({ dataset, addIssue }) => {
		if (!dataset.typed || dataset.value === undefined) return;
		if (!/^[A-Za-z0-9._-]{1,64}$/.test(dataset.value)) {
			addIssue({
				message: "INSTANCE_ID must be 1 to 64 letters, digits, '.', '_' or '-'",
			});
		}
	}),
);

const withDefault = <T>(
	schema: v.GenericSchema<string | undefined, T | undefined>,
	fallback: T,
) =>
	v.pipe(
		schema,
		v.transform((value) => value ?? fallback),
	);

/** A whole number of days, at least 1. */
const days = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			if (!/^\d+$/.test(dataset.value) || Number(dataset.value) < 1) {
				addIssue({
					message: `${name} must be a whole number of days (1 or more)`,
				});
			}
		}),
		v.transform((value) => (value === undefined ? undefined : Number(value))),
	);

/** A whole number of seconds, at least 1. */
const seconds = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			if (!/^\d+$/.test(dataset.value) || Number(dataset.value) < 1) {
				addIssue({
					message: `${name} must be a whole number of seconds (1 or more)`,
				});
			}
		}),
		v.transform((value) => (value === undefined ? undefined : Number(value))),
	);

/** A number above 0 and at most 1. */
const fraction = (name: string) =>
	v.pipe(
		text,
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			const value = Number(dataset.value);
			if (!/^\d*\.?\d+$/.test(dataset.value) || value <= 0 || value > 1) {
				addIssue({
					message: `${name} must be a number above 0 and at most 1`,
				});
			}
		}),
		v.transform((value) => (value === undefined ? undefined : Number(value))),
	);

export const DB_SSL_MODES = ["verify", "no-verify", "off"] as const;
export const GROUPS_SOURCES = ["access_token", "id_token", "userinfo"] as const;
export const STORAGE_BACKENDS = ["local", "s3"] as const;
export const LOG_LEVELS = [
	"fatal",
	"error",
	"warn",
	"info",
	"debug",
	"trace",
	"silent",
] as const;

/** The variables the host reads itself. The plugins' variables are added below. */
const coreVariables = {
	/** Overrides the version from package.json, e.g. with the image tag or git SHA. */
	APP_VERSION: { schema: text },
	/** The public origin of the app, e.g. `https://tingbok.example.org` (no path). Required. */
	PUBLIC_URL: {
		schema: v.pipe(
			text,
			v.rawCheck(({ dataset, addIssue }) => {
				if (!dataset.typed || dataset.value === undefined) return;
				const url = URL.parse(dataset.value);
				if (!url || !/^https?:$/.test(url.protocol)) {
					addIssue({
						message: "PUBLIC_URL must be an absolute http:// or https:// URL",
					});
				} else if (url.pathname !== "/" || url.search || url.hash) {
					addIssue({
						message:
							"PUBLIC_URL must be an origin without a path, query or fragment",
					});
				}
			}),
			v.transform((value) => value && new URL(value).origin),
		),
	},
	DB_HOST: { schema: withDefault(text, "localhost") },
	DB_PORT: { schema: withDefault(port("DB_PORT"), 5432) },
	/** Required. */
	DB_NAME: { schema: text },
	/** Required. */
	DB_USER: { schema: text },
	/** Required (secret). */
	DB_PASSWORD: secret,
	DB_PASSWORD_FILE: secret,
	DB_SSL: {
		schema: withDefault(
			v.pipe(
				text,
				v.union(
					[v.undefined(), v.picklist(DB_SSL_MODES)],
					"DB_SSL must be one of verify, no-verify, off",
				),
			),
			"off",
		),
	},
	/** A PEM with the CA that signs the database server certificate (secret). */
	DB_SSL_CA: secret,
	DB_SSL_CA_FILE: secret,
	/**
	 * The login that runs migrations (schema owner), when it differs from DB_USER. Unset: DB_USER
	 * migrates. Each instance migrates at startup as this login and serves requests as DB_USER.
	 */
	DB_MIGRATE_USER: { schema: text },
	/** Required with DB_MIGRATE_USER (secret). */
	DB_MIGRATE_PASSWORD: secret,
	DB_MIGRATE_PASSWORD_FILE: secret,
	/**
	 * The login that purges old audit entries, the only one allowed to delete them. Unset: the
	 * migrating login (DB_MIGRATE_USER, otherwise DB_USER) purges.
	 */
	DB_AUDIT_PURGE_USER: { schema: text },
	/** Required with DB_AUDIT_PURGE_USER (secret). */
	DB_AUDIT_PURGE_PASSWORD: secret,
	DB_AUDIT_PURGE_PASSWORD_FILE: secret,
	/** The most connections each instance's pool opens. */
	DB_POOL_MAX: { schema: withDefault(poolSize("DB_POOL_MAX"), 10) },
	/** The most connections each plugin's pool opens, per instance (each plugin has its own login). */
	PLUGIN_DB_POOL_MAX: {
		schema: withDefault(poolSize("PLUGIN_DB_POOL_MAX"), 2),
	},
	/** How long an idle connection of a plugin's pool stays open. */
	PLUGIN_DB_IDLE_TIMEOUT_SECONDS: {
		schema: withDefault(seconds("PLUGIN_DB_IDLE_TIMEOUT_SECONDS"), 60),
	},
	/** The bus connection's host and port when they differ from DB_HOST and DB_PORT. */
	DB_BUS_HOST: { schema: text },
	DB_BUS_PORT: { schema: port("DB_BUS_PORT") },
	/** How often the bus sends a heartbeat through its own connection. */
	BUS_HEARTBEAT_INTERVAL_SECONDS: {
		schema: withDefault(seconds("BUS_HEARTBEAT_INTERVAL_SECONDS"), 5),
	},
	/**
	 * Without a heartbeat coming back for this long, the bus connection counts as dead: it is closed
	 * and opened again.
	 */
	BUS_HEARTBEAT_TIMEOUT_SECONDS: {
		schema: withDefault(seconds("BUS_HEARTBEAT_TIMEOUT_SECONDS"), 15),
	},
	/** The share (0 to 1) of the database's notification queue in use from which the bus is degraded. */
	BUS_QUEUE_USAGE_WARN: {
		schema: withDefault(fraction("BUS_QUEUE_USAGE_WARN"), 0.5),
	},
	/** Required (secret): the base64 encoding of 32 random bytes. */
	SETTINGS_ENCRYPTION_KEY: secret,
	SETTINGS_ENCRYPTION_KEY_FILE: secret,
	/** Required. The OpenID Connect provider's issuer URL (its discovery document lives below it). */
	OIDC_ISSUER: {
		schema: v.pipe(
			text,
			v.rawCheck(({ dataset, addIssue }) => {
				if (!dataset.typed || dataset.value === undefined) return;
				const url = URL.parse(dataset.value);
				if (!url || !/^https?:$/.test(url.protocol) || url.search || url.hash) {
					addIssue({
						message:
							"OIDC_ISSUER must be an absolute http:// or https:// URL without a query or fragment",
					});
				}
			}),
			v.transform((value) => value?.replace(/\/+$/, "")),
		),
	},
	/** Required. The app's client id at the provider. */
	OIDC_CLIENT_ID: { schema: text },
	/** Required (secret). The app's client secret at the provider. */
	OIDC_CLIENT_SECRET: secret,
	OIDC_CLIENT_SECRET_FILE: secret,
	/** The scopes requested at sign-in, separated by spaces. `offline_access` yields a refresh token. */
	OIDC_SCOPES: {
		schema: v.pipe(
			withDefault(text, "openid profile email offline_access"),
			v.transform((value) => value.split(/\s+/)),
			v.check(
				(scopes) => scopes.includes("openid"),
				"OIDC_SCOPES must include openid",
			),
		),
	},
	/**
	 * The claim that holds the user's groups: a name, or a dotted path into nested claims (for
	 * example `realm_access.roles`). A claim whose whole name contains dots is found first.
	 */
	OIDC_GROUPS_CLAIM: { schema: withDefault(text, "groups") },
	/** Where the groups claim is read: `access_token` (default), `id_token` or `userinfo`. */
	OIDC_GROUPS_SOURCE: {
		schema: withDefault(
			v.pipe(
				text,
				v.union(
					[v.undefined(), v.picklist(GROUPS_SOURCES)],
					`OIDC_GROUPS_SOURCE must be one of ${GROUPS_SOURCES.join(", ")}`,
				),
			),
			"access_token",
		),
	},
	/** Required. The group whose members are admins, exactly as the provider sends it. */
	OIDC_ADMIN_GROUP: { schema: text },
	/** How old a user's groups may get before the next request refreshes them at the provider. */
	GROUPS_REFRESH_INTERVAL_SECONDS: {
		schema: withDefault(seconds("GROUPS_REFRESH_INTERVAL_SECONDS"), 300),
	},
	/**
	 * While the provider cannot be reached, the last groups stay in use until they are this old;
	 * then the user must sign in again.
	 */
	GROUPS_MAX_AGE_SECONDS: {
		schema: withDefault(seconds("GROUPS_MAX_AGE_SECONDS"), 86_400),
	},
	/**
	 * How often every user with an unexpired session has their groups refreshed at the provider,
	 * whether or not they make a request (the background refresh, a job of the queue).
	 */
	GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS: {
		schema: withDefault(
			seconds("GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS"),
			14_400,
		),
	},
	/**
	 * Audit entries older than this many days may be purged. Unset: they are kept until an admin
	 * purges them with an explicit age.
	 */
	AUDIT_RETENTION_DAYS: { schema: days("AUDIT_RETENTION_DAYS") },
	PLUGIN_UPDATE_CHECK: { schema: flag("PLUGIN_UPDATE_CHECK") },
	/**
	 * Where stored files live: `local` (a directory that every instance mounts; see
	 * STORAGE_LOCAL_DIR) or `s3` (an S3-compatible bucket; see the STORAGE_S3_* variables).
	 */
	STORAGE_BACKEND: {
		schema: withDefault(
			v.pipe(
				text,
				v.union(
					[v.undefined(), v.picklist(STORAGE_BACKENDS)],
					`STORAGE_BACKEND must be one of ${STORAGE_BACKENDS.join(", ")}`,
				),
			),
			"local",
		),
	},
	/**
	 * Required for the `local` backend: the directory that every instance mounts. A relative path is
	 * resolved from the working directory.
	 */
	STORAGE_LOCAL_DIR: { schema: text },
	/** The endpoint of an S3-compatible server, as an absolute URL. Unset: AWS. */
	STORAGE_S3_ENDPOINT: {
		schema: v.pipe(
			text,
			v.check((value) => {
				if (value === undefined) return true;
				const url = URL.parse(value);
				return url !== null && /^https?:$/.test(url.protocol);
			}, "STORAGE_S3_ENDPOINT must be an absolute http:// or https:// URL"),
		),
	},
	/** Required for the `s3` backend. */
	STORAGE_S3_REGION: { schema: text },
	/** Required for the `s3` backend. */
	STORAGE_S3_BUCKET: { schema: text },
	/** Required for the `s3` backend. The access key id is not a secret. */
	STORAGE_S3_ACCESS_KEY_ID: { schema: text },
	/** Required (secret) for the `s3` backend. */
	STORAGE_S3_SECRET_ACCESS_KEY: secret,
	STORAGE_S3_SECRET_ACCESS_KEY_FILE: secret,
	/** Path-style addressing (`endpoint/bucket/key`), which most S3-compatible servers need. */
	STORAGE_S3_FORCE_PATH_STYLE: { schema: flag("STORAGE_S3_FORCE_PATH_STYLE") },
	/**
	 * A pending upload (reserved, its bytes possibly still being written) older than this is
	 * abandoned: its row and object are removed, and its commit then fails.
	 */
	STORAGE_PENDING_GRACE_SECONDS: {
		schema: withDefault(seconds("STORAGE_PENDING_GRACE_SECONDS"), 3600),
	},
	/**
	 * An object that no row names is removed once it is this old (it may belong to an upload that
	 * is still running).
	 */
	STORAGE_ORPHAN_GRACE_SECONDS: {
		schema: withDefault(seconds("STORAGE_ORPHAN_GRACE_SECONDS"), 86_400),
	},
	/** The Chromium binary for PDF export. Unset: the one Playwright installed (development) or none. */
	CHROMIUM_PATH: { schema: text },
	/** How many PDFs one instance renders at the same time (browser pages in one Chromium). */
	PDF_POOL_SIZE: { schema: withDefault(poolSize("PDF_POOL_SIZE"), 2) },
	/** A PDF that is not finished after this many seconds is abandoned and answered with an error. */
	PDF_TIMEOUT_SECONDS: {
		schema: withDefault(seconds("PDF_TIMEOUT_SECONDS"), 30),
	},
	/**
	 * Starts Chromium with `--no-sandbox`. Only for the container image, where the user namespace
	 * sandbox is unavailable; the image sets it.
	 */
	PDF_NO_SANDBOX: { schema: flag("PDF_NO_SANDBOX") },
	/**
	 * A font file for PDF exports (TrueType, OpenType, WOFF or WOFF2), used instead of the bundled Liberation
	 * Sans, for example one with the characters of a script that Liberation lacks. Read at the first export.
	 */
	PDF_FONT_PATH: { schema: text },
	/**
	 * The name this instance reports in its log lines. Unset, each process picks a new random name at
	 * startup. Letters, digits, `.`, `_` and `-`, at most 64 characters.
	 */
	INSTANCE_ID: { schema: instanceId },
	/**
	 * Bearer token that the metrics endpoint (`/metrics`) requires. Unset, the endpoint does not exist.
	 */
	METRICS_TOKEN: secret,
	METRICS_TOKEN_FILE: secret,
	/** The lowest level that is logged. */
	LOG_LEVEL: {
		schema: withDefault(
			v.pipe(
				text,
				v.union(
					[v.undefined(), v.picklist(LOG_LEVELS)],
					`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}`,
				),
			),
			"info",
		),
	},
	/**
	 * The instance default for search engines: `true` hides public pages from them, `false` allows
	 * indexing. Unset is the same as `false`. Meeting types and protocols can override it.
	 */
	SEO_NOINDEX: {
		schema: v.pipe(
			text,
			v.union(
				[v.undefined(), v.picklist(["0", "1", "false", "true"])],
				"SEO_NOINDEX must be true, false, 1 or 0",
			),
			v.transform((value) =>
				value === undefined ? undefined : value === "1" || value === "true",
			),
		),
	},
	/**
	 * The outgoing allow-list of webhooks (§10.7, ADR 0067). Off by default: a webhook URL an administrator
	 * types must not reach the instance's own network. `1` allows every private address; a list allows the
	 * named hosts, and `http://host` also allows plain HTTP to that host (`http://*` to every host).
	 */
	WEBHOOK_ALLOW_PRIVATE: { schema: outboundList("WEBHOOK_ALLOW_PRIVATE") },
	/**
	 * Runs the job workers and the schedule, and serves no HTTP or WebSocket traffic. Cannot be
	 * combined with WORKER_DISABLED.
	 */
	WORKER_ONLY: { schema: flag("WORKER_ONLY") },
	/**
	 * Serves HTTP and WebSockets but runs no job workers and no schedule; its jobs are still
	 * enqueued and run by the other instances.
	 */
	WORKER_DISABLED: { schema: flag("WORKER_DISABLED") },
	/** Where Docker and Kubernetes secrets are mounted. */
	SECRETS_DIR: { schema: withDefault(text, "/run/secrets") },
};

/** One variable a plugin declares (`manifest.env`), as the build collected it. */
export type PluginEnvEntry = {
	readonly plugin: string;
	readonly name: string;
	readonly kind: "text" | "outbound";
	readonly secret: boolean;
};

/** The schema of a variable a plugin declares: its kind, and a secret's `secret` schema. */
function pluginVariable(
	name: string,
	kind: PluginEnvEntry["kind"],
	secretValue: boolean,
): v.GenericSchema {
	if (kind === "outbound") return outboundList(name);
	return secretValue ? secret.schema : text;
}

/**
 * The variables the plugins declare (`manifest.env`, collected at build time): each with its schema, and a
 * secret's `NAME_FILE` as the host's own secrets have. A name the host or another plugin already reads is refused
 * when the app starts.
 */
export function pluginVariables(
	declarations: readonly PluginEnvEntry[],
): Record<string, { schema: v.GenericSchema }> {
	const declared: Record<string, { schema: v.GenericSchema }> = {};
	for (const { plugin, name, kind, secret: confidential } of declarations) {
		if (Object.hasOwn(coreVariables, name) || Object.hasOwn(declared, name)) {
			throw new Error(`${plugin} declares ${name}, which is already declared`);
		}
		declared[name] = { schema: pluginVariable(name, kind, confidential) };
		if (confidential) {
			declared[`${name}_FILE`] = { schema: secret.schema };
		}
	}
	return declared;
}

/** The plugins' declared variables, for the configuration (their values by plugin). */
export const pluginDeclarations: readonly PluginEnvEntry[] = pluginEnv;

/** Every variable the app reads: the host's and the plugins' declared ones. */
export const variables = defineEnvVars({
	...coreVariables,
	...pluginVariables(pluginEnv),
});

export type EnvValues = {
	[K in keyof typeof variables]: v.InferOutput<(typeof variables)[K]["schema"]>;
};
