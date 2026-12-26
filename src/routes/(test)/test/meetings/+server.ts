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

/**
 * Test-only. `?op=compile&protocol=<id>` compiles the protocol on this instance, as the compile of a draft does,
 * and answers its status. `?op=type-settings&type=<id>&patch=<JSON>` writes a meeting type's settings.
 * `?op=rename&type=<id>&name=<name>` saves its settings with another name, as the settings form does.
 * `?op=access&type=<id>&public=<a,b>` replaces its access lists by these groups on the public one, as the admin form does.
 * `?op=approval&input=<JSON>` sets a protocol's approval on this instance through the plugin's `setApproval`
 * action, as the system, and answers the approval.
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
		case "approval": {
			const approval = await callAction({
				registrations,
				transact: runInPluginTransaction,
				plugin: PLUGIN,
				name: "setApproval",
				input: JSON.parse(url.searchParams.get("input") ?? "{}"),
				actor: { kind: "system" },
				policy: await loadPolicy(),
				...resourceRefsOf(db),
			});
			return json({ approval, marker: MARKER });
		}
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
