/*
 * The meeting type admin's remote functions: create and delete (admins), the settings of a type
 * (its managers) and its access lists (admins). Each is thin: the schema validates, the permission
 * is checked, and the server module makes the change in one transaction with its audit entry.
 */
import { invalid, redirect } from "@sveltejs/kit";
import { m } from "#lib/i18n/generated/messages.js";
import {
	conflictOf,
	createMeetingType,
	deleteMeetingType,
	replaceAccessLists,
	replaceRules,
	updateMeetingType,
} from "#lib/server/meeting-types/admin.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { auditRequestOf, type AuditActor } from "#lib/server/audit/log.ts";
import { transaction } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { MeetingTypeRef } from "./meeting-type-ref.schema.ts";
import {
	CreateMeetingType,
	SaveAccessLists,
	SaveMeetingTypeSettings,
	SaveRules,
} from "./meeting-types.schema.ts";

/** The audit actor of the signed-in user who calls (the permission check has signed them in). */
function userOf(user: { id: string } | undefined): AuditActor {
	return { kind: "user", id: user!.id };
}

/**
 * Creates a meeting type (`core:meeting-type.admin`) and opens its settings. A name that another type
 * has is a field problem; the form is not stored.
 */
export const create = remoteForm(
	CreateMeetingType,
	{ permission: "core:meeting-type.admin", write: false },
	async (input, { event }, issue) => {
		const id = await transaction(async (tx) => {
			const conflict = await conflictOf(tx, input);
			if (conflict === "name") return { conflict };
			if (conflict === "short-name") return { conflict };
			return {
				id: await createMeetingType(tx, input, event.locals.i18n.locale, {
					hooks: hookEngine.core,
					actor: userOf(event.locals.user),
					request: auditRequestOf(event),
				}),
			};
		});
		if ("conflict" in id) {
			invalid(
				id.conflict === "name"
					? issue.name(m.meeting_type_error_name_taken())
					: issue.shortName(m.meeting_type_error_short_name_taken()),
			);
		}
		redirect(303, `/meeting-types/${id.id}`);
	},
);

/**
 * Saves a type's settings (`core:meeting-type.manage` on the type): name, short name, the search-engine
 * setting, the anonymous reading flag, recurrence, defaults, the agenda and the fields. One transaction,
 * audited with the settings before and after.
 */
export const saveSettings = remoteForm(
	SaveMeetingTypeSettings,
	{
		permission: "core:meeting-type.manage",
		resource: ({ id }) => ({ kind: "type", id }),
		write: true,
	},
	async (input, { tx, event }, issue) => {
		const conflict = await conflictOf(tx, input, input.id);
		if (conflict === "name")
			invalid(issue.name(m.meeting_type_error_name_taken()));
		if (conflict === "short-name") {
			invalid(issue.shortName(m.meeting_type_error_short_name_taken()));
		}
		const found = await updateMeetingType(tx, input.id, input, {
			hooks: hookEngine.core,
			actor: userOf(event.locals.user),
			request: auditRequestOf(event),
		});
		if (!found) raise("meeting-type-not-found");
		return { saved: true as const };
	},
);

/**
 * Replaces a type's rules (`core:meeting-type.manage` on the type): one transaction, audited with the rules before
 * and after. The scheduler picks up the change on its next reconcile.
 */
export const saveRules = remoteForm(
	SaveRules,
	{
		permission: "core:meeting-type.manage",
		resource: ({ id }) => ({ kind: "type", id }),
		write: true,
	},
	async ({ id, rules }, { tx, event }) => {
		const found = await replaceRules(tx, id, rules, {
			hooks: hookEngine.core,
			actor: userOf(event.locals.user),
			request: auditRequestOf(event),
		});
		if (!found) raise("meeting-type-not-found");
		return { saved: true as const };
	},
);

/**
 * Replaces a type's four access lists as a whole (`core:meeting-type.admin`): one transaction, audited
 * before and after, and the cached lists dropped on every instance. Open collaboration connections
 * that lost internal read are closed through the same bus topic.
 */
export const saveAccessLists = remoteForm(
	SaveAccessLists,
	{ permission: "core:meeting-type.admin", write: true },
	async ({ id, access }, { tx, event }) => {
		const found = await replaceAccessLists(tx, id, access, {
			hooks: hookEngine.core,
			actor: userOf(event.locals.user),
			request: auditRequestOf(event),
		});
		if (!found) raise("meeting-type-not-found");
		return { saved: true as const };
	},
);

/**
 * Deletes a type (`core:meeting-type.admin`). A type with protocols is refused with a typed error; the
 * deletion itself runs in its own transaction, so the redirect comes after the commit.
 */
export const remove = remoteForm(
	MeetingTypeRef,
	{ permission: "core:meeting-type.admin", write: false },
	async ({ id }, { event }) => {
		const outcome = await transaction((tx) =>
			deleteMeetingType(tx, id, {
				hooks: hookEngine.core,
				actor: userOf(event.locals.user),
				request: auditRequestOf(event),
			}),
		);
		if (outcome === "not-found") raise("meeting-type-not-found");
		if (outcome === "has-protocols") raise("meeting-type-has-protocols");
		redirect(303, "/meeting-types?deleted=1");
	},
);
