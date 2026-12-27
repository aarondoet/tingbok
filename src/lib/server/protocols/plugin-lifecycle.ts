/*
 * Moving a protocol along its lifecycle for a plugin (`ctx.protocols.changeStatus`, `publish` and `unpublish`),
 * for whoever its code acts for: the same functions as the buttons of the protocol's page, with the same
 * permissions, hooks and publishing checks. At system level the plugin's manifest declares it.
 */
import type { ProtocolReader } from "@tingbok/plugin-sdk";
import { isFrozen } from "../collab/access.ts";
import type { Database, Transaction } from "../db/client.ts";
import { raise } from "../errors.ts";
import type { CoreHooks } from "../hook-points.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, PermissionId } from "../permissions/types.ts";
import { pluginAuditActor } from "../protocol-access/plugin-actor.ts";
import { demandPermission } from "./planned.ts";
import {
	publishProtocol,
	type PublishDeps,
	unpublishProtocol,
} from "./publish.ts";
import { performAction } from "./status.ts";

export type PluginLifecycleDeps = {
	database: Database;
	/** The plugin that asks; the audit log names it. */
	pluginId: string;
	hooks: CoreHooks;
	loadPolicy(): Promise<Policy>;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
	/** Refuses a system-level change the manifest does not declare. */
	demand(right: "lifecycle", actor: Actor): void;
	enqueueCompile(tx: Transaction, protocolId: string): Promise<unknown>;
	/** What a publish needs, with the PDFs in this language. */
	publishing(locale: string): Promise<PublishDeps>;
	/** The language a user saved. */
	userLocale(userId: string): Promise<string | undefined>;
	/** The language without a saved one. */
	defaultLocale: string;
};

export function pluginLifecycle(
	deps: () => PluginLifecycleDeps,
): Pick<ProtocolReader, "changeStatus" | "publish" | "unpublish"> {
	/** The protocol's status, once whoever the plugin acts for may do this to it. */
	const allowed = async (
		current: PluginLifecycleDeps,
		protocolId: string,
		permission: PermissionId,
	) => {
		const actor = current.actor();
		current.demand("lifecycle", actor);
		const row = await current.database.query.protocol.findFirst({
			columns: { id: true, typeId: true, status: true },
			where: { id: protocolId },
		});
		if (!row) raise("protocol-not-found");
		await demandPermission(current, actor, permission, {
			kind: "protocol",
			id: row.id,
			typeId: row.typeId,
			published: isFrozen(row.status),
		});
		return {
			status: row.status,
			actor,
			change: {
				hooks: current.hooks,
				actor: pluginAuditActor(current.pluginId, actor),
			},
		};
	};
	return {
		async changeStatus({ protocolId, to }) {
			const current = deps();
			const { status, change } = await allowed(
				current,
				protocolId,
				"core:protocol.edit",
			);
			const action =
				to === "draft" ? "compile" : status === "planned" ? "start" : "reopen";
			await current.database.transaction((tx) =>
				performAction(tx, protocolId, action, {
					...change,
					enqueueCompile: current.enqueueCompile,
				}),
			);
		},
		async publish({ protocolId, locale }) {
			const current = deps();
			const { actor, change } = await allowed(
				current,
				protocolId,
				"core:protocol.publish",
			);
			const saved =
				locale ??
				(actor.kind === "user"
					? await current.userLocale(actor.id)
					: undefined);
			await publishProtocol(
				await current.publishing(saved ?? current.defaultLocale),
				protocolId,
				{ actor: change.actor },
			);
		},
		async unpublish(protocolId) {
			const current = deps();
			const { change } = await allowed(
				current,
				protocolId,
				"core:protocol.unpublish",
			);
			await current.database.transaction((tx) =>
				unpublishProtocol(tx, protocolId, change),
			);
		},
	};
}
