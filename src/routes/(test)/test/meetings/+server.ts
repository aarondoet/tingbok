import { error, json } from "@sveltejs/kit";
import { callAction } from "#lib/plugin-runtime/actions.ts";
import {
	hookEngine,
	registrations,
	runInPluginTransaction,
} from "#lib/plugin-runtime/instance.ts";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import { db } from "#lib/server/db/index.ts";
import {
	replaceAccessLists,
	updateMeetingType,
} from "#lib/server/meeting-types/admin.ts";
import { loadPolicy } from "#lib/server/permissions/index.ts";
import { appendUpdateIn, notifyOpenRooms } from "#lib/server/collab/index.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { editFrontMatter } from "#lib/server/protocol-access/front-matter-write.ts";
import { protocolAccessDeps } from "#lib/server/protocol-access/index.ts";
import { resourceRefsOf } from "#lib/server/permissions/resources.ts";
import { compileProtocol } from "#lib/server/indexer/compile.ts";
import { instanceIndexerDeps } from "#lib/server/indexer/index.ts";
import type { RequestHandler } from "./$types";
import {
	globalSettings,
	typeSettings,
} from "../../../../plugins/builtin/meetings/manifest.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const PLUGIN = "builtin:meetings" as const;

/** Calls an action as the system, with the input of the request. */
const call = async (url: URL, plugin: string, name: string) =>
	callAction({
		registrations,
		transact: runInPluginTransaction,
		plugin: plugin as typeof PLUGIN,
		name,
		input: JSON.parse(url.searchParams.get("input") ?? "{}"),
		actor: { kind: "system" },
		policy: await loadPolicy(),
		...resourceRefsOf(db),
	});

/**
 * Test-only. `?op=compile&protocol=<id>` compiles the protocol on this instance, as the compile of a draft does,
 * and answers its status. `?op=type-settings&type=<id>&patch=<JSON>` writes a meeting type's settings.
 * `?op=rename&type=<id>&name=<name>` saves its settings with another name, as the settings form does.
 * `?op=access&type=<id>&public=<a,b>` replaces its access lists by these groups on the public one, as the admin form does.
 * `?op=move&protocol=<id>&date=<date>` writes another date into the protocol's front matter, as a plugin does.
 * `?op=indexed&protocol=<id>&type=<id>` reports from this instance that the protocol's text was indexed.
 * `?op=approval&input=<JSON>` sets a protocol's approval on this instance through the plugin's `setApproval`
 * action, as the system, and answers the approval.
 * `?op=action&plugin=<id>&name=<action>&input=<JSON>` calls an action of any plugin on this instance, as the system.
 */
async function handle(url: URL) {
	switch (url.searchParams.get("op")) {
		case "compile": {
			const result = await compileProtocol(
				await instanceIndexerDeps(),
				url.searchParams.get("protocol") ?? "",
			);
			return json({ status: result.status, marker: MARKER });
		}
		case "type-settings": {
			const patch = JSON.parse(url.searchParams.get("patch") ?? "{}") as Record<
				string,
				unknown
			>;
			await settingsStore()
				.forPlugin(PLUGIN, {
					global: globalSettings,
					meetingType: typeSettings,
				})
				.type(url.searchParams.get("type") ?? "")
				.set(patch as never, { actor: { kind: "user", id: "test-admin" } });
			return json({ ok: true, marker: MARKER });
		}
		case "rename": {
			const id = url.searchParams.get("type") ?? "";
			await db().transaction(async (tx) => {
				const row = await tx.query.meetingType.findFirst({ where: { id } });
				await updateMeetingType(
					tx,
					id,
					{ ...row!, name: url.searchParams.get("name") ?? "" },
					{ hooks: hookEngine.core, actor: { kind: "system" } },
				);
			});
			return json({ ok: true, marker: MARKER });
		}
		case "access": {
			const groups = (url.searchParams.get("public") ?? "").split(",");
			await db().transaction((tx) =>
				replaceAccessLists(
					tx,
					url.searchParams.get("type") ?? "",
					{
						public: groups.filter((group) => group !== ""),
						internal: [],
						editorial: [],
						manage: [],
					},
					{ hooks: hookEngine.core, actor: { kind: "system" } },
				),
			);
			return json({ ok: true, marker: MARKER });
		}
		case "move": {
			await editFrontMatter(
				{
					...protocolAccessDeps(),
					pluginId: PLUGIN,
					registry: liveSyntaxRegistry,
					appendIn: appendUpdateIn,
					afterCommit: notifyOpenRooms,
				},
				url.searchParams.get("protocol") ?? "",
				"date",
				() => url.searchParams.get("date"),
				{ kind: "system" },
			);
			return json({ ok: true, marker: MARKER });
		}
		case "indexed": {
			const protocolId = url.searchParams.get("protocol") ?? "";
			const typeId = url.searchParams.get("type") ?? "";
			await db().transaction((tx) =>
				hookEngine.core.run(
					"document.indexed",
					{ protocolId, typeId, upToId: 0 },
					{ tx },
				),
			);
			return json({ ok: true, marker: MARKER });
		}
		case "approval": {
			const approval = await call(url, PLUGIN, "setApproval");
			return json({ approval, marker: MARKER });
		}
		case "action": {
			const answer = await call(
				url,
				url.searchParams.get("plugin") ?? "",
				url.searchParams.get("name") ?? "",
			);
			return json({ answer, marker: MARKER });
		}
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
