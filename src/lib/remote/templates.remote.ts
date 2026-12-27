/*
 * The PDF template admin's remote functions (`core:template.manage`, admins): create, save, reset and
 * delete a template, remove an asset, select the template of a meeting type, and the live preview.
 * Uploading an asset is a route (`/admin/templates/<id>/assets`), as files do not travel through
 * remote functions.
 */
import { invalid, isHttpError, redirect } from "@sveltejs/kit";
import { hookEngine } from "../plugin-runtime/instance.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { remoteCommand, remoteForm } from "#lib/server/remote-functions.ts";
import { previewTemplate } from "#lib/server/pdf/preview.ts";
import { checkTemplate } from "#lib/server/pdf/render.ts";
import {
	createTemplate,
	deleteTemplate,
	removeAsset,
	resetTemplate,
	saveTemplate,
	type TemplateContext,
} from "#lib/server/pdf/templates.ts";
import { storage } from "#lib/server/storage/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { RequestEvent } from "@sveltejs/kit";
import {
	CreateTemplate,
	PreviewTemplate,
	RemoveTemplateAsset,
	SaveTemplate,
	TemplateRef,
} from "./templates.schema.ts";

/** Who acts and the request, for the audit entries (the permission check has signed the user in). */
function contextOf(event: RequestEvent): TemplateContext {
	return {
		actor: { kind: "user", id: event.locals.user!.id },
		request: auditRequestOf(event),
		clock: () => Temporal.Now.instant(),
	};
}

/** Shows a name another template has as a problem of the name field; any other error is raised as it is. */
function refuse(
	error: unknown,
	issue: { name(message: string): unknown },
): never {
	if (isHttpError(error) && error.body.code === "template-name-taken") {
		invalid(issue.name(error.body.message) as never);
	}
	throw error;
}

/** Creates a template whose first version is the default template, and opens it. */
export const create = remoteForm(
	CreateTemplate,
	{ permission: "core:template.manage", write: false },
	async (input, { event }, issue) => {
		const id = await transaction((tx) =>
			createTemplate(tx, input, contextOf(event)),
		).catch((error: unknown) => refuse(error, issue));
		redirect(303, `/admin/templates/${id}`);
	},
);

/** Saves the name and the four texts as a new version; a Liquid syntax error or a taken name is a field problem. */
export const save = remoteForm(
	SaveTemplate,
	{ permission: "core:template.manage", write: false },
	async (input, { event }, issue) => {
		const problem = checkTemplate(input);
		if (problem) {
			invalid(
				issue[problem.part](
					m.admin_templates_error_syntax({ message: problem.message }),
				),
			);
		}
		await transaction((tx) =>
			saveTemplate(tx, input.id, input, contextOf(event)),
		).catch((error: unknown) => refuse(error, issue));
		redirect(303, `/admin/templates/${input.id}?saved=1`);
	},
);

/** Saves the default template's texts as a new version. */
export const reset = remoteForm(
	TemplateRef,
	{ permission: "core:template.manage", write: false },
	async ({ id }, { event }) => {
		await transaction((tx) => resetTemplate(tx, id, contextOf(event)));
		redirect(303, `/admin/templates/${id}?reset=1`);
	},
);

/** Deletes a template; the types that used it export with the default again. */
export const remove = remoteForm(
	TemplateRef,
	{ permission: "core:template.manage", write: false },
	async ({ id }, { event }) => {
		await transaction((tx) => deleteTemplate(tx, id, contextOf(event)));
		redirect(303, "/admin/templates?deleted=1");
	},
);

/** Removes an asset by saving a new version without it. */
export const removeAssetForm = remoteForm(
	RemoveTemplateAsset,
	{ permission: "core:template.manage", write: false },
	async (input, { event }) => {
		await transaction((tx) =>
			removeAsset(
				tx,
				{ templateId: input.id, name: input.name },
				contextOf(event),
			),
		);
		redirect(303, `/admin/templates/${input.id}?saved=1`);
	},
);

/** Renders the sample protocol with the texts in the editor; template errors come back as a result. */
export const preview = remoteCommand(
	PreviewTemplate,
	{ permission: "core:template.manage", write: false },
	async ({ id, ...texts }, { event }) => {
		const zone = await getTimezone();
		return previewTemplate({
			database: db(),
			storage: storage(),
			hooks: hookEngine.core,
			templateId: id,
			texts,
			generatedAt: Temporal.Now.instant()
				.toZonedDateTimeISO(zone)
				.toPlainDateTime()
				.toString({ smallestUnit: "minute" })
				.replace("T", " "),
			lang: event.locals.i18n.locale,
			timeZone: zone,
		});
	},
);
