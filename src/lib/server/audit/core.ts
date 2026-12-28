/**
 * Core's audit entries, one function per action, so every caller writes the same
 * shape. The sign-in entry (`core:auth.login`) is written by the database itself, with the session
 * (`audit_session_login` trigger); see ADR 0024.
 */
import type { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/client.ts";
import {
	type AuditActor,
	type AuditRequest,
	type AuditWriter,
	appendAudit,
} from "./log.ts";

type Clock = () => Temporal.Instant;

/** `core:auth.logout`: the user signed out and ended `sessionId`. */
export function auditLogout(
	tx: Transaction,
	{
		userId,
		sessionId,
		request,
	}: { userId: string; sessionId: string; request: AuditRequest },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:auth.logout",
			actor: { kind: "user", id: userId },
			target: { kind: "session", id: sessionId },
			request,
		},
		clock,
	);
}

/**
 * `core:auth.login-failed`: a sign-in at the provider came back without a session. `reason` is the
 * error code (better-auth's or the provider's), never a token or code.
 */
export function auditLoginFailed(
	writer: AuditWriter,
	{ reason, request }: { reason: string; request: AuditRequest },
	clock?: Clock,
) {
	return appendAudit(
		writer,
		{
			action: "core:auth.login-failed",
			actor: { kind: "anonymous" },
			metadata: { reason },
			request,
		},
		clock,
	);
}

/**
 * `core:auth.confirmed`: the user signed in again at the provider to confirm a step. `core:auth.confirm-failed`: that
 * did not work, for the `reason` the user was shown.
 */
export function auditConfirmation(
	writer: AuditWriter,
	{
		userId,
		sessionId,
		reason,
		request,
	}: {
		userId: string;
		sessionId: string;
		reason?: string | undefined;
		request: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		writer,
		{
			action:
				reason === undefined
					? "core:auth.confirmed"
					: "core:auth.confirm-failed",
			actor: { kind: "user", id: userId },
			target: { kind: "session", id: sessionId },
			...(reason === undefined ? {} : { metadata: { reason } }),
			request,
		},
		clock,
	);
}

/**
 * `core:user.groups-changed`: the provider reported a different group set for the user (at a
 * sign-in or a refresh). Names only, before and after.
 */
export function auditGroupsChanged(
	tx: Transaction,
	{
		userId,
		before,
		after,
	}: { userId: string; before: string[]; after: string[] },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:user.groups-changed",
			actor: { kind: "system" },
			target: { kind: "user", id: userId },
			metadata: { before: [...before].sort(), after: [...after].sort() },
		},
		clock,
	);
}

/** `core:user.deleted`: an account that was no longer used was deleted (ADR 0074). */
export function auditUserDeleted(
	tx: Transaction,
	{ userId, actor }: { userId: string; actor: AuditActor },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:user.deleted",
			actor,
			target: { kind: "user", id: userId },
		},
		clock,
	);
}

/**
 * `core:dataset.purged`: a plugin purged records of a dataset (ADR 0074): which plugin, on whose behalf and how
 * many. The dataset's own handler audits each record it changes.
 */
export function auditDatasetPurged(
	tx: Transaction,
	{
		plugin,
		dataset,
		count,
		actor,
	}: { plugin: string; dataset: string; count: number; actor: AuditActor },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:dataset.purged",
			actor,
			target: { kind: "dataset", id: dataset },
			metadata: { plugin, count },
		},
		clock,
	);
}

/** `core:session.ended-others`: the user signed out on every other browser. */
export function auditOtherSessionsEnded(
	tx: Transaction,
	{
		userId,
		keptSessionId,
		endedSessionIds,
		request,
	}: {
		userId: string;
		keptSessionId: string;
		endedSessionIds: string[];
		request: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:session.ended-others",
			actor: { kind: "user", id: userId },
			target: { kind: "user", id: userId },
			metadata: { keptSessionId, endedSessionIds },
			request,
		},
		clock,
	);
}

/** A meeting type's four access lists: the group names on each. */
export type AccessLists = Record<
	"public" | "internal" | "editorial" | "manage",
	string[]
>;

/**
 * `core:meeting-type.access-changed`: an admin changed a type's access lists. Write it
 * in the transaction that replaces the lists, with the lists before and after.
 */
export function auditAccessListsChanged(
	tx: Transaction,
	{
		actor,
		typeId,
		before,
		after,
		request,
	}: {
		actor: AuditActor;
		typeId: string;
		before: AccessLists;
		after: AccessLists;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	const sorted = (lists: AccessLists): AccessLists => ({
		public: [...lists.public].sort(),
		internal: [...lists.internal].sort(),
		editorial: [...lists.editorial].sort(),
		manage: [...lists.manage].sort(),
	});
	return appendAudit(
		tx,
		{
			action: "core:meeting-type.access-changed",
			actor,
			target: { kind: "meeting-type", id: typeId },
			metadata: { before: sorted(before), after: sorted(after) },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/**
 * `core:plugin.purged`: a plugin's database schema and login were removed (docs/adr/0036). `relayed`
 * counts the events it had not yet handed to the core outbox, which were moved there first.
 */
export function auditPluginPurged(
	tx: Transaction,
	{
		plugin,
		schema,
		relayed,
	}: { plugin: string; schema: string; relayed: number },
	actor: AuditActor,
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:plugin.purged",
			actor,
			target: { kind: "plugin", id: plugin },
			metadata: { schema, relayed },
		},
		clock,
	);
}

/**
 * `core:hook.failed`: an `after` hook's handler failed for the last time, so its delivery is dead.
 * The entry is written on its own (by the instance), not in a transaction of the change.
 */
export function auditHookFailed(
	writer: AuditWriter,
	{
		point,
		owner,
		handler,
		error,
	}: { point: string; owner: string; handler: string; error: string },
	clock?: Clock,
) {
	return appendAudit(
		writer,
		{
			action: "core:hook.failed",
			actor: { kind: "system" },
			target: { kind: "hook", id: handler },
			metadata: { point, owner, error: error.slice(0, 500) },
		},
		clock,
	);
}

/**
 * `core:plugin.enabled` and `core:plugin.disabled`: an admin changed what runs on every instance
 *. `version` is the installed version, `epoch` the activation epoch the change
 * made, and `cascade` the plugins that stopped running (or, for an enable, the ones that started)
 * with it. Written in the transaction of the change.
 */
export function auditPluginEnablement(
	tx: Transaction,
	{
		plugin,
		enabled,
		version,
		epoch,
		cascade,
		request,
	}: {
		plugin: string;
		enabled: boolean;
		version: string;
		epoch: number;
		cascade: readonly string[];
		request?: AuditRequest;
	},
	actor: AuditActor,
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: enabled ? "core:plugin.enabled" : "core:plugin.disabled",
			actor,
			target: { kind: "plugin", id: plugin },
			metadata: { version, epoch, cascade: [...cascade] },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/**
 * `core:meeting-type.created`, `core:meeting-type.updated` and `core:meeting-type.deleted`: a meeting
 * type's settings (name, short name, the defaults, agenda, fields, recurrence, search-engine setting)
 * before and after the change, written in the transaction that makes it. Access lists are audited
 * by `auditAccessListsChanged`.
 */
export function auditMeetingTypeChanged(
	tx: Transaction,
	{
		action,
		actor,
		typeId,
		before,
		after,
		request,
	}: {
		action: "created" | "updated" | "deleted";
		actor: AuditActor;
		typeId: string;
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: `core:meeting-type.${action}`,
			actor,
			target: { kind: "meeting-type", id: typeId },
			metadata: { before: before ?? null, after: after ?? null },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/** A protocol was created (`core:protocol.created`): its type, slug and starting status. */
export function auditProtocolCreated(
	tx: Transaction,
	{
		actor,
		protocolId,
		after,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		after: Record<string, unknown>;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.created",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { before: null, after },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/** A protocol changed status (`core:protocol.status-changed`): from, to and whether it was a compile that did it. */
export function auditProtocolStatusChanged(
	tx: Transaction,
	{
		actor,
		protocolId,
		before,
		after,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		before: Record<string, unknown>;
		after: Record<string, unknown>;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.status-changed",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { before, after },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/** A plugin changed a protocol's text (`core:protocol.edited`): which one, and the user it acted for. */
export function auditProtocolEdited(
	tx: Transaction,
	{ actor, protocolId }: { actor: AuditActor; protocolId: string },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.edited",
			actor,
			target: { kind: "protocol", id: protocolId },
		},
		clock,
	);
}

/** A rule locked a protocol's agenda (`core:protocol.agenda-locked`), in the transaction that sets it. */
export function auditAgendaLocked(
	tx: Transaction,
	{
		actor,
		protocolId,
		rule,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		rule: string;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.agenda-locked",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { rule },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/**
 * A user with `core:protocol.agenda.override` changed the outline of a locked agenda
 * (`core:protocol.agenda-restructured`), in the transaction that stores the change.
 */
export function auditAgendaRestructured(
	tx: Transaction,
	{ actor, protocolId }: { actor: AuditActor; protocolId: string },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.agenda-restructured",
			actor,
			target: { kind: "protocol", id: protocolId },
		},
		clock,
	);
}

/** A protocol's text was compiled (`core:protocol.compiled`): how far the compile read. */
export function auditProtocolCompiled(
	tx: Transaction,
	{
		actor,
		protocolId,
		after,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		after: Record<string, unknown>;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.compiled",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { before: null, after },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/** A protocol was deleted (`core:protocol.deleted`): what it was when it went. */
export function auditProtocolDeleted(
	tx: Transaction,
	{
		actor,
		protocolId,
		before,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		before: Record<string, unknown>;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.deleted",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { before, after: null },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/** A person saved the current text as a named version (`core:protocol.version-named`). */
export function auditVersionNamed(
	tx: Transaction,
	{
		actor,
		protocolId,
		versionId,
		label,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		versionId: string;
		label: string;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.version-named",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { versionId, label },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/**
 * A person restored an earlier version (`core:protocol.version-restored`): the text was changed by a
 * new update and `versionId` is the version that records the result. History is not rewritten.
 */
export function auditVersionRestored(
	tx: Transaction,
	{
		actor,
		protocolId,
		restoredFromId,
		versionId,
		request,
	}: {
		actor: AuditActor;
		protocolId: string;
		restoredFromId: string;
		versionId: string;
		request?: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:protocol.version-restored",
			actor,
			target: { kind: "protocol", id: protocolId },
			metadata: { restoredFromId, versionId },
			...(request ? { request } : {}),
		},
		clock,
	);
}

/**
 * `core:token.created`: an admin created an API key. The secret is never recorded; the key's name,
 * scopes and expiry are.
 */
export function auditApiKeyCreated(
	tx: Transaction,
	{
		keyId,
		name,
		scopes,
		expiresAt,
		userId,
		request,
	}: {
		keyId: string;
		name: string;
		scopes: string[];
		expiresAt: string | null;
		userId: string;
		request: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:token.created",
			actor: { kind: "user", id: userId },
			target: { kind: "token", id: keyId },
			metadata: { name, scopes: [...scopes].sort(), expiresAt },
			request,
		},
		clock,
	);
}

/** `core:token.revoked`: an admin revoked an API key, which never works again. */
export function auditApiKeyRevoked(
	tx: Transaction,
	{
		keyId,
		userId,
		request,
	}: { keyId: string; userId: string; request: AuditRequest },
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: "core:token.revoked",
			actor: { kind: "user", id: userId },
			target: { kind: "token", id: keyId },
			request,
		},
		clock,
	);
}

/** `core:token.used`: a request authenticated with an API key. */
export function auditApiKeyUsed(
	writer: AuditWriter,
	{ keyId, request }: { keyId: string; request: AuditRequest },
	clock?: Clock,
) {
	return appendAudit(
		writer,
		{
			action: "core:token.used",
			actor: { kind: "token", id: keyId },
			target: { kind: "token", id: keyId },
			request,
		},
		clock,
	);
}

/**
 * A webhook endpoint change (`core:webhook.created`, `core:webhook.updated`,
 * `core:webhook.secret-rotated`, `core:webhook.deleted`, `core:webhook.redelivered`). The URL is
 * recorded as its host only (a URL can carry a token in its path), and the secret never.
 */
export function auditWebhookChanged(
	tx: Transaction,
	{
		action,
		endpointId,
		host,
		events,
		enabled,
		userId,
		request,
	}: {
		action:
			| "core:webhook.created"
			| "core:webhook.updated"
			| "core:webhook.secret-rotated"
			| "core:webhook.deleted"
			| "core:webhook.redelivered";
		endpointId: string;
		host: string;
		events: string[];
		enabled: boolean;
		userId: string;
		request: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action,
			actor: { kind: "user", id: userId },
			target: { kind: "webhook", id: endpointId },
			metadata: { host, events: [...events].sort(), enabled },
			request,
		},
		clock,
	);
}

/**
 * An export of all instance data (`core:instance-export.requested`, `core:instance-export.download-started`
 * and `core:instance-export.downloaded`, when every byte was sent): who took a copy of everything, and when.
 */
export function auditInstanceExport(
	tx: Transaction,
	{
		action,
		exportId,
		userId,
		request,
	}: {
		action: "requested" | "download-started" | "downloaded";
		exportId: string;
		userId: string;
		request: AuditRequest;
	},
	clock?: Clock,
) {
	return appendAudit(
		tx,
		{
			action: `core:instance-export.${action}`,
			actor: { kind: "user", id: userId },
			target: { kind: "instance-export", id: exportId },
			request,
		},
		clock,
	);
}
