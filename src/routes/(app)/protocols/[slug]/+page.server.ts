import { error, redirect } from "@sveltejs/kit";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { displayOf } from "#lib/editor/preview/display.ts";
import { previewBlocks } from "#lib/editor/preview/render.ts";
import { outlineOf } from "#lib/protocols/outline.ts";
import { listAttachments } from "#lib/server/attachments/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { actionsFor, changedSinceCompile } from "#lib/protocols/lifecycle.ts";
import { newestUpdateId } from "#lib/server/protocol-access/document.ts";
import {
	protocolAccessDeps,
	readProtocolText,
} from "#lib/server/protocol-access/index.ts";
import { readProtocolLayout } from "#lib/server/protocol-layout.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { lintDirectoryFrom } from "#lib/plugin-runtime/directory.ts";
import { readableTags } from "#lib/server/indexer/tags.ts";
import { lintOccurrencesFrom } from "#lib/plugin-runtime/occurrences.ts";
import { lintSettingsOf } from "#lib/plugin-runtime/lint-settings.ts";
import {
	dateOf,
	sameDateProtocols,
} from "#lib/server/protocol-access/access.ts";
import { indexingOfRow, instanceNoindex } from "#lib/server/seo/index.ts";
import { dateTextOf } from "#lib/server/protocols/list.ts";
import { protocolBadges } from "#lib/server/protocols/badges.ts";
import { loadBlockViews } from "#lib/server/protocols/block-views.ts";
import { liveBlockViewDeps } from "#lib/plugin-runtime/block-views.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { PageServerLoad } from "./$types";

/**
 * A protocol's page: its text as a read-only view (the public version unless the reader may read the
 * internal one, or `?version=public` asks for it), and the editors for readers who may open the room.
 * Protocols that are being published or are published are read-only. Text leaves the server only
 * through `readProtocolText`.
 */
export const load: PageServerLoad = async ({ locals, url, params }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const row = await db().query.protocol.findFirst({
		where: { slug: params.slug },
		with: {
			type: {
				columns: {
					name: true,
					shortName: true,
					fields: true,
					indexing: true,
					anonymousRead: true,
				},
			},
		},
	});
	if (!row) error(404);
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
	const frozen = row.status === "publishing" || row.status === "published";
	const ref = {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: frozen,
	};
	const canInternal = policy.can(actor, "core:protocol.read-internal", ref);
	// Editing rights on the protocol whatever its status: plugins below the read-only view act on a frozen
	// protocol without changing its text (such as approving its minutes).
	const isEditor = policy.can(actor, "core:protocol.edit", ref);
	const canEdit = !frozen && isEditor;
	const canPublish =
		row.status === "draft" && policy.can(actor, "core:protocol.publish", ref);
	const canUnpublish =
		row.status === "published" &&
		policy.can(actor, "core:protocol.unpublish", ref);
	const canDelete =
		row.status !== "publishing" &&
		policy.can(actor, "core:protocol.delete", ref);
	// The protocol's own setting, then its type's, then the instance's, then the plugins' (SPEC 10.9).
	const indexing = await indexingOfRow(
		{ hooks: hookEngine.core, instanceNoindex: instanceNoindex() },
		row,
		row.type.indexing,
	);
	const showPublic =
		url.searchParams.get("version") === "public" || !canInternal;
	// `readProtocolText` answers nothing for a reader without read permission: the same 404 as a missing one.
	const text = await readProtocolText(protocolAccessDeps(), row.id, actor, {
		version: showPublic ? "public" : "internal",
	});
	if (text === undefined) error(404);
	const registry = liveSyntaxRegistry();
	const outline = outlineOf(
		previewBlocks(
			text,
			registry.parseOptions,
			displayOf(registry, {
				locale: locals.i18n.locale,
				timeZone: await getTimezone({ protocol: { id: row.id } }),
				inApp: true,
			}),
		),
		{
			planned: row.status === "planned",
		},
	);
	await loadBlockViews(liveBlockViewDeps(), outline, {
		protocolId: row.id,
		version: showPublic ? "public" : "internal",
		actor,
	});
	const directory = await lintDirectoryFrom((point, payload) =>
		hookEngine.core.run(point, payload),
	);
	// Internal attachments are listed only for readers who may read internal parts.
	const attachments = await listAttachments(db(), row.id, {
		internal: canInternal,
	});
	return {
		id: row.id,
		slug: row.slug,
		attachments,
		canUpload: !frozen && policy.can(actor, "core:attachment.upload", ref),
		typeName: row.type.name,
		/** The type's definition: the editors check the front matter against it, as publishing does. */
		meetingType: { short: row.type.shortName, fields: row.type.fields },
		typeId: row.typeId,
		date: dateTextOf(row),
		status: row.status,
		version: row.version,
		draftedAt: row.draftedAt,
		/** When the agenda was locked, once it is (SPEC §6.6); the page and the editors show the lock. */
		agendaLockedAt: row.agendaLockedAt,
		canOverrideAgenda: policy.can(actor, "core:protocol.agenda.override", ref),
		/** The protocol's date, which the lint rules see; the editors' lint and quick fixes use it. */
		protocolDate: dateOf(row),
		/** The lint's type and plugin settings; only editors get the settings. */
		pluginRules: {
			type: { id: row.typeId, shortName: row.type.shortName },
			settings: canEdit ? await lintSettingsOf(row.typeId) : {},
		},
		compiledAt: row.compiledAt,
		actions: canEdit ? actionsFor(row.status) : [],
		textChanged:
			row.status === "draft" &&
			changedSinceCompile(
				row.compiledUpToId,
				await newestUpdateId(db(), row.id),
			),
		planned: row.status === "planned",
		hasInternal: row.hasInternal,
		canInternal,
		canEdit,
		isEditor,
		/** What the plugins say about the protocol, under its title (ADR 0070). */
		badges: await protocolBadges(
			{
				database: db(),
				policy,
				run: (point, payload) => hookEngine.core.run(point, payload),
			},
			{ protocolId: row.id, typeId: row.typeId, actor, page: "app" },
		),
		/** The people the editors' lint checks mentions against; only editors get the list, others whether there is one. */
		directory: canEdit ? directory : directory && [],
		/** The `#tag` names of the protocols the editor may read internally; only editors get them. */
		tags: canEdit ? await readableTags(db(), policy, actor) : [],
		/** The IDs the plugins know, for the editors' lint; only editors get them. */
		items: canEdit
			? {
					...(await lintOccurrencesFrom(
						(point, payload) => hookEngine.answers(point, payload),
						row.id,
						{ kind: "user", id: locals.user.id },
					)),
					sameDate: await sameDateProtocols(db(), policy, actor, row.id),
				}
			: { earlierOccurrences: [], knownNamespaces: [] },
		canPublish,
		canUnpublish,
		canDelete,
		indexing: indexing.index ? ("index" as const) : ("noindex" as const),
		indexingSource: indexing.source,
		ownIndexing: row.indexing,
		anonymousRead: row.type.anonymousRead,
		canIndexing: policy.can(actor, "core:protocol.indexing", ref),
		indexingSaved: url.searchParams.get("indexing") === "1",
		showPublic,
		openEditors: !frozen && canInternal,
		outline,
		layout: await readProtocolLayout(db(), locals.user.id),
		timeZone: await getTimezone({ protocol: { id: row.id } }),
		locale: locals.i18n.locale,
		userName: locals.user.name,
	};
};
