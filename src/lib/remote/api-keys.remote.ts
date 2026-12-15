/*
 * The API key remote functions: the admin list, the scope choices, creating a key (its
 * secret is shown once, in the form's result) and revoking one. All need `core:token.manage`.
 */
import { invalid } from "@sveltejs/kit";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import {
	createApiKey as createKey,
	listApiKeys,
	revokeApiKey as revokeKey,
	scopeChoices,
} from "#lib/server/api-keys/service.ts";
import { checkScopes, expiryOf } from "#lib/server/api-keys/keys.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { db } from "#lib/server/db/index.ts";
import { permissionRegistry } from "#lib/server/permissions/index.ts";
import { remoteForm, remoteQuery } from "#lib/server/remote-functions.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { CreateApiKey, RevokeApiKey } from "./api-keys.schema.ts";

/**
 * The until date of the form (`YYYY-MM-DD`): a real date after today in the instance's zone. Any
 * other value ends the request with a field error.
 */
function untilOf(
	text: string,
	timeZone: string,
	issue: { until(message: string): unknown },
): Temporal.PlainDate {
	const message = m.api_keys_error_until();
	let date: Temporal.PlainDate;
	try {
		date = Temporal.PlainDate.from(text);
	} catch {
		invalid(issue.until(message) as never);
	}
	if (
		Temporal.PlainDate.compare(date, Temporal.Now.plainDateISO(timeZone)) <= 0
	) {
		invalid(issue.until(message) as never);
	}
	return date;
}

/** Every key, newest first, with its status. */
export const apiKeys = remoteQuery({ permission: "core:token.manage" }, () =>
	listApiKeys(db()),
);

/** The permissions a key may hold, for the form's checkboxes. */
export const apiKeyScopes = remoteQuery(
	{ permission: "core:token.manage" },
	() => scopeChoices(permissionRegistry()),
);

/**
 * Creates a key. The result carries the secret, which the page shows once. An `until` date is the
 * last day the key works; it must be in the future in the instance's zone.
 */
export const createApiKey = remoteForm(
	CreateApiKey,
	{ permission: "core:token.manage", write: true },
	async (input, { tx, event }, issue) => {
		const registry = permissionRegistry();
		const checked = checkScopes(
			input.scopes,
			(id) => registry.get(id) !== undefined,
		);
		if (!checked.ok) invalid(issue.scopes(m.api_keys_error_scopes()));
		const timeZone = await getTimezone();
		const until =
			input.expiry === "until"
				? untilOf(input.until, timeZone, issue)
				: undefined;
		const now = Temporal.Now.instant();
		const created = await createKey(
			tx,
			{
				name: input.name,
				scopes: checked.scopes,
				expiresAt: expiryOf({ choice: input.expiry, now, until, timeZone }),
				userId: event.locals.user!.id,
				request: auditRequestOf(event),
			},
			() => now,
		);
		return { id: created.id, name: input.name, secret: created.secret };
	},
);

/** Revokes a key for good. Revoking a revoked key changes nothing. */
export const revokeApiKey = remoteForm(
	RevokeApiKey,
	{ permission: "core:token.manage", write: true },
	async (input, { tx, event }) => {
		const revoked = await revokeKey(tx, {
			keyId: input.keyId,
			userId: event.locals.user!.id,
			request: auditRequestOf(event),
		});
		return { revoked };
	},
);
