/*
 * The search-engine remote functions (P7-7): a protocol's "Search engines" choice
 * (`core:protocol.indexing`, editorial). A form, so it works without JavaScript.
 */
import { invalid, redirect } from "@sveltejs/kit";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import type { Resource } from "#lib/server/permissions/types.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { instanceNoindex } from "#lib/server/seo/index.ts";
import { setProtocolIndexing } from "#lib/server/seo/protocol-setting.ts";
import {
	assetDeps,
	removeAsset,
	saveSettings,
	seoSetting,
	SettingsConflictError,
} from "#lib/server/seo/index.ts";
import { readInstanceSetting } from "#lib/server/db/instance-settings.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { LocalizedString, SeoSettings } from "#lib/seo/settings.ts";
import {
	RemoveSeoAsset,
	SaveSeoSettings,
	SetProtocolIndexing,
} from "./seo.schema.ts";

/** The protocol as a permission resource, read before the permission is checked. */
async function protocolResource({
	protocolId,
}: {
	protocolId: string;
}): Promise<Resource> {
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	return {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: row.status === "published",
	};
}

/** Sets the protocol's search-engine choice, also after publishing, and shows the protocol again. */
export const setIndexing = remoteForm(
	SetProtocolIndexing,
	{
		permission: "core:protocol.indexing",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		const slug = await transaction(async (tx) => {
			const result = await setProtocolIndexing(
				tx,
				{ hooks: hookEngine.core, instanceNoindex: instanceNoindex() },
				{
					protocolId: input.protocolId,
					value: input.indexing,
					actor: { kind: "user", id: event.locals.user!.id },
					request: auditRequestOf(event),
				},
			);
			if (result === "missing") raise("protocol-not-found");
			return (await tx.query.protocol.findFirst({
				columns: { slug: true },
				where: { id: input.protocolId },
			}))!.slug;
		});
		redirect(303, `/protocols/${slug}?indexing=1#search-engines`);
	},
);

/** A localised text from the two core fields; empty texts are left out, none at all is `undefined`. */
function localizedOf(en: string, de: string): LocalizedString | undefined {
	const value: LocalizedString = {
		...(en === "" ? {} : { en }),
		...(de === "" ? {} : { de }),
	};
	return Object.keys(value).length === 0 ? undefined : value;
}

/**
 * Saves the site name, the description and the image's alt text (`core:seo.manage`, admins). The alt
 * text is required while a share image is set. One transaction with the audit entry and the event.
 */
export const saveSeo = remoteForm(
	SaveSeoSettings,
	{ permission: "core:seo.manage", write: false },
	async (input, { event }, issue) => {
		const outcome = await transaction(async (tx) => {
			const { value: before, version } = await readInstanceSetting(
				tx,
				seoSetting,
			);
			const imageAlt = localizedOf(input.imageAltEn, input.imageAltDe);
			if (before.image && imageAlt === undefined) {
				return issue.imageAltEn(m.seo_admin_alt_required());
			}
			const value: SeoSettings = {
				...before,
				siteName: input.siteName,
				description: localizedOf(input.descriptionEn, input.descriptionDe),
				imageAlt: before.image ? imageAlt : undefined,
			};
			const saved = await saveSettings(tx, {
				value,
				before,
				expectedVersion: version,
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
			});
			return saved ? undefined : "conflict";
		});
		if (outcome === "conflict") raise("seo-settings-changed");
		if (outcome !== undefined) invalid(outcome);
		redirect(303, "/admin/seo?saved=1");
	},
);

/** Removes the share image or the favicon (`core:seo.manage`): the bundled defaults serve again. */
export const removeImage = remoteForm(
	RemoveSeoAsset,
	{ permission: "core:seo.manage", write: false },
	async ({ part }, { event }) => {
		try {
			await removeAsset(assetDeps(), part, {
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
			});
		} catch (error) {
			if (error instanceof SettingsConflictError) raise("seo-settings-changed");
			throw error;
		}
		redirect(303, "/admin/seo?saved=1");
	},
);
