import { error, redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { permissionsOverview } from "#lib/server/permissions/index.ts";
import { languageOptions } from "#lib/server/i18n.ts";
import { recurrenceOf, settingsOf } from "#lib/server/meeting-types/view.ts";
import { ruleRowsOf } from "#lib/rules/form.ts";
import { currentActivation } from "#lib/plugin-runtime/live.ts";
import {
	ruleActionViews,
	ruleTriggerViews,
} from "#lib/server/rules/parts-view.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { instanceIndexing } from "#lib/server/seo/index.ts";
import type { PageServerLoad } from "./$types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A meeting type's settings (`core:meeting-type.manage` on the type, so its managers and the admins).
 * The access lists, the group suggestions and the delete action are for administrators.
 */
export const load: PageServerLoad = async ({ locals, params, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	if (!UUID.test(params.id)) error(404, "Not found");
	const { actor, policy } = await requirePermission(
		"core:meeting-type.manage",
		{ kind: "type", id: params.id },
		locals,
	);
	const row = await db().query.meetingType.findFirst({
		where: { id: params.id },
		with: { access: true },
	});
	if (!row) error(404, "Not found");

	const admin = policy.can(actor, "core:meeting-type.admin");
	const today = Temporal.Now.plainDateISO(await getTimezone());
	const protocol = await db().query.protocol.findFirst({
		columns: { id: true },
		where: { typeId: row.id },
	});
	const overview = admin ? await permissionsOverview() : undefined;
	const lists = {
		public: [],
		internal: [],
		editorial: [],
		manage: [],
	} as Record<"public" | "internal" | "editorial" | "manage", string[]>;
	for (const access of row.access) lists[access.level].push(access.groupName);

	const rules = ruleRowsOf(row.rules);
	const running = currentActivation().order;

	return {
		id: row.id,
		name: row.name,
		shortName: row.shortName,
		settings: settingsOf(row),
		// The rules as the editor's rows (managers edit them, see `saveRules`).
		rules,
		// What the rules may wait for and run: core's, those of the plugins that run, and those a rule has already.
		ruleTriggers: ruleTriggerViews(
			running,
			rules.map((rule) => rule.kind),
		),
		ruleActions: ruleActionViews(
			running,
			rules.map((rule) => rule.action),
		),
		// The protocols a rule's preview can use, the newest first.
		protocols: await db().query.protocol.findMany({
			columns: { id: true, slug: true },
			where: { typeId: row.id },
			orderBy: { startsAtLocal: "desc" },
			limit: 50,
		}),
		recurrence: recurrenceOf(row, today),
		today,
		admin,
		hasProtocols: protocol !== undefined,
		access: lists,
		// Every group the instance knows; `seen` is false for groups no sign-in has sent yet.
		groups: (overview?.groups ?? []).map((group) => ({
			name: group.name,
			seen: group.lastSeenAt !== undefined,
		})),
		// The languages the fields' labels are written in; the current one is shown only when it is
		// not available (disabled), so it is left out here.
		languages: languageOptions(locals.i18n.locale)
			.filter((option) => !option.disabled)
			.map((option) => ({ tag: option.locale, label: option.label })),
		instanceIndexing: instanceIndexing(),
		templates: await db().query.pdfTemplate.findMany({
			columns: { id: true, name: true },
			orderBy: { name: "asc" },
		}),
	};
};
