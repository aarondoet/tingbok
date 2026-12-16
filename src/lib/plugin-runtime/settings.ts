/*
 * Plugin settings in three scopes (ADR 0037): global (admins), user and meeting type.
 * Values are validated with the plugin's Valibot schema on every read and write. Secret fields are
 * encrypted at rest and never leave the server: `view()` returns the other values and the names of
 * the secrets that are set. A write is one transaction: the values, the audit entry, the outbox
 * event `<plugin>/settings.changed` and a `cache` bus message that drops the cached values on every
 * instance. Reads are cached (the stored form, encrypted) with that invalidation and a short TTL.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { and, eq } from "drizzle-orm";
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";
import {
	type AuditActor,
	type AuditRequest,
	appendAudit,
} from "../server/audit/log.ts";
import type { Database, Transaction } from "../server/db/client.ts";
import { meetingType } from "../server/db/schema/meeting-types.ts";
import { pluginSetting } from "../server/db/schema/plugin-setting.ts";
import { openSecret, sealSecret } from "./settings-secrets.ts";
import {
	applyPatch,
	changedKeys,
	type Field,
	maskSecrets,
	secretsSet,
	settingsFields,
	type SettingsIssue,
	type Values,
	withoutSecrets,
	mapSecrets,
} from "@tingbok/plugin-sdk/runtime";

/** The settings objects a plugin declares, one per scope. */
export type SettingsSchemaSet = {
	global?: v.GenericSchema;
	user?: v.GenericSchema;
	meetingType?: v.GenericSchema;
};

/** What a client may see of one scope: the plain values, and the secret fields that hold a value. */
export type SettingsView = { values: Values; secrets: string[] };

export type WriteOptions = {
	actor: AuditActor;
	request?: AuditRequest;
	/** The patch comes from the generated form, which may not write a `custom` setting. */
	generated?: boolean;
};

/** One scope of one plugin. */
export interface ScopeSettings {
	/** The validated values, secrets decrypted. Server code only. */
	get(): Promise<Values>;
	/** What the browser may receive: no secret value, only which secrets are set. */
	view(): Promise<SettingsView>;
	/** Applies a patch in one transaction. See `applyPatch` for the meaning of each value. */
	set(patch: Values, options: WriteOptions): Promise<void>;
}

/** `ctx.settings` of one plugin. */
export interface PluginSettings {
	global: ScopeSettings;
	user(userId: string): ScopeSettings;
	type(typeId: string): ScopeSettings;
}

export type SettingsDeps = {
	database: Database;
	/** The 32-byte key from `SETTINGS_ENCRYPTION_KEY`. */
	key: Uint8Array;
	cache: {
		cached<T>(
			key: string,
			loader: () => Promise<T>,
			options: { invalidatedBy: string },
		): Promise<T>;
	};
	/** Publishes a `cache` message in the transaction (delivered only if it commits). */
	publish(tx: Transaction, topic: string): Promise<void>;
	emit(
		tx: Transaction,
		event: { name: string; payload: unknown },
	): Promise<string>;
	/** Fires the core `settings.changed` hook in the transaction that stored the values (key names only). */
	fire(
		tx: Transaction,
		payload: {
			pluginId: PluginId;
			scope: Scope;
			scopeId?: string;
			changed: string[];
		},
	): Promise<unknown>;
	clock?: () => Temporal.Instant;
};

export class SettingsValidationError extends Error {
	constructor(readonly issues: SettingsIssue[]) {
		super(
			`The settings are invalid: ${issues.map((issue) => `${issue.path || "(root)"}: ${issue.message}`).join("; ")}`,
		);
		this.name = "SettingsValidationError";
	}
}

export class SettingsTypeNotFoundError extends Error {
	constructor(readonly typeId: string) {
		super(`The meeting type ${typeId} does not exist`);
		this.name = "SettingsTypeNotFoundError";
	}
}

/** A stored value that no longer validates against the schema (a plugin changed its schema). */
export class SettingsStoredError extends Error {
	constructor(readonly pluginId: string) {
		super(`The stored settings of ${pluginId} do not match its schema`);
		this.name = "SettingsStoredError";
	}
}

type Scope = "global" | "user" | "meetingType";
type Ref = { pluginId: PluginId; scope: Scope; id: string };

type ScopeDef = { schema: v.GenericSchema; fields: Field[] };

/** The settings store of the instance: `forPlugin` binds a plugin's declared schemas. */
export function createSettings(deps: SettingsDeps) {
	const now = deps.clock ?? (() => Temporal.Now.instant());

	function forPlugin(
		pluginId: PluginId,
		schemas: SettingsSchemaSet,
	): PluginSettings {
		const defs = {
			global: scopeDef(schemas.global),
			user: scopeDef(schemas.user),
			meetingType: scopeDef(schemas.meetingType),
		};
		const handle = (scope: Scope, id: string): ScopeSettings => {
			const ref: Ref = { pluginId, scope, id };
			return scopeHandle(deps, now, ref, defs[scope]);
		};
		return {
			global: handle("global", ""),
			user: (userId) => handle("user", userId),
			type: (typeId) => handle("meetingType", typeId),
		};
	}

	return { forPlugin };
}

function scopeDef(schema: v.GenericSchema | undefined): ScopeDef {
	if (!schema) return { schema: v.object({}), fields: [] };
	return { schema, fields: settingsFields(schema) };
}

function scopeHandle(
	deps: SettingsDeps,
	now: () => Temporal.Instant,
	ref: Ref,
	def: ScopeDef,
): ScopeSettings {
	const topic = `settings:${ref.pluginId}:${ref.scope}:${ref.id}`;
	const aad = `${ref.pluginId}|${ref.scope}|${ref.id}`;
	const stored = () =>
		deps.cache.cached(topic, () => readStored(deps.database, ref), {
			invalidatedBy: topic,
		});

	return {
		async get() {
			const value = await stored();
			const plain =
				value === undefined ? {} : openAll(deps.key, def.fields, value, aad);
			const result = v.safeParse(def.schema, plain);
			if (!result.success) throw new SettingsStoredError(ref.pluginId);
			return result.output as Values;
		},

		async view() {
			const value = await stored();
			if (value === undefined) return { values: {}, secrets: [] };
			const sealed = value as Values;
			return {
				values: withoutSecrets(def.fields, sealed),
				secrets: secretsSet(def.fields, sealed),
			};
		},

		async set(patch, options) {
			const known = new Set(
				def.fields
					.filter((field) => !(options.generated && field.kind === "custom"))
					.map((field) => field.key),
			);
			const unknown = Object.keys(patch).filter((key) => !known.has(key));
			if (unknown.length > 0) {
				throw new SettingsValidationError(
					unknown.map((key) => ({
						path: key,
						message: "not a setting of this scope",
					})),
				);
			}
			await deps.database.transaction(async (tx) => {
				const locked = await lockStored(tx, ref, now());
				const base =
					locked.stored === undefined
						? {}
						: openAll(deps.key, def.fields, locked.stored, aad);
				const merged = applyPatch(def.fields, base, patch);
				const result = v.safeParse(def.schema, merged);
				if (!result.success) {
					throw new SettingsValidationError(issuesOf(result.issues));
				}
				const next = result.output as Values;
				const changed = changedKeys(base, next);
				if (changed.length === 0) return;

				await locked.store(sealAll(deps.key, def.fields, next, aad));
				const scopeDetails = ref.scope === "global" ? {} : { scopeId: ref.id };
				await appendAudit(
					tx,
					{
						action: "core:settings.changed",
						actor: options.actor,
						target: { kind: "plugin", id: ref.pluginId },
						metadata: {
							scope: ref.scope,
							...scopeDetails,
							changed,
							before: pick(maskSecrets(def.fields, base), changed),
							after: pick(maskSecrets(def.fields, next), changed),
						},
						...(options.request ? { request: options.request } : {}),
					},
					now,
				);
				await deps.emit(tx, {
					name: `${ref.pluginId}/settings.changed`,
					payload: { scope: ref.scope, ...scopeDetails, changed },
				});
				await deps.fire(tx, {
					pluginId: ref.pluginId,
					scope: ref.scope,
					...scopeDetails,
					changed,
				});
				await deps.publish(tx, topic);
			});
		},
	};
}

/** The stored (sealed) values of one scope; undefined while nothing is stored. */
async function readStored(
	database: Database,
	ref: Ref,
): Promise<unknown | undefined> {
	if (ref.scope === "meetingType") {
		const row = await database.query.meetingType.findFirst({
			where: { id: ref.id },
			columns: { pluginConfig: true },
		});
		if (!row) return undefined;
		return (row.pluginConfig as Values)[ref.pluginId];
	}
	const row = await database.query.pluginSetting.findFirst({
		where: { pluginId: ref.pluginId, scope: ref.scope, scopeId: ref.id },
		columns: { value: true },
	});
	return row?.value ?? undefined;
}

/**
 * Locks the scope's row for the rest of the transaction and returns its stored value with a writer.
 * A meeting type's settings sit in its row; global and user settings get their row on first write.
 */
async function lockStored(
	tx: Transaction,
	ref: Ref,
	updatedAt: Temporal.Instant,
): Promise<{
	stored: unknown | undefined;
	store(value: unknown): Promise<void>;
}> {
	if (ref.scope === "meetingType") {
		const [row] = await tx
			.select({ config: meetingType.pluginConfig })
			.from(meetingType)
			.where(eq(meetingType.id, ref.id))
			.for("update");
		if (!row) throw new SettingsTypeNotFoundError(ref.id);
		const config = row.config as Values;
		return {
			stored: config[ref.pluginId],
			store: async (value) => {
				await tx
					.update(meetingType)
					.set({ pluginConfig: { ...config, [ref.pluginId]: value } })
					.where(eq(meetingType.id, ref.id));
			},
		};
	}
	const key = and(
		eq(pluginSetting.pluginId, ref.pluginId),
		eq(pluginSetting.scope, ref.scope),
		eq(pluginSetting.scopeId, ref.id),
	);
	await tx
		.insert(pluginSetting)
		.values({ pluginId: ref.pluginId, scope: ref.scope, scopeId: ref.id })
		.onConflictDoNothing();
	const [row] = await tx
		.select({ value: pluginSetting.value })
		.from(pluginSetting)
		.where(key)
		.for("update");
	return {
		stored: row?.value ?? undefined,
		store: async (value) => {
			await tx.update(pluginSetting).set({ value, updatedAt }).where(key);
		},
	};
}

function openAll(
	key: Uint8Array,
	fields: readonly Field[],
	sealed: unknown,
	aad: string,
): Values {
	return mapSecrets(fields, sealed as Values, (path, value) =>
		openSecret(key, value, `${aad}|${path}`),
	);
}

function sealAll(
	key: Uint8Array,
	fields: readonly Field[],
	plain: Values,
	aad: string,
): Values {
	return mapSecrets(fields, plain, (path, value) =>
		sealSecret(key, value, `${aad}|${path}`),
	);
}

function pick(values: Values, keys: readonly string[]): Values {
	return Object.fromEntries(keys.map((key) => [key, values[key]]));
}

/** The validation issues as paths and messages (a root issue has the empty path). */
export function issuesOf(
	issues: readonly v.BaseIssue<unknown>[],
): SettingsIssue[] {
	return issues.map((issue) => ({
		path: (issue.path ?? []).map((segment) => String(segment.key)).join("."),
		message: issue.message,
	}));
}
