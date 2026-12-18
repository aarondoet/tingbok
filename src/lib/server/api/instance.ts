/*
 * The REST API wired to this instance: its database, policy, API keys, plugin routes and shared limiter.
 * Built per request; nothing in it outlives the request except the database and the bus.
 */
import { loadPolicy } from "../permissions/index.ts";
import {
	hookEngine,
	registrations,
	verifyApiToken,
} from "#lib/plugin-runtime/instance.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { lintDirectoryFrom } from "#lib/plugin-runtime/directory.ts";
import { lintOccurrencesFrom } from "#lib/plugin-runtime/occurrences.ts";
import { protocolAccessDeps } from "../protocol-access/index.ts";
import { sameDateProtocols } from "../protocol-access/access.ts";
import { appendToAgendaItem } from "../protocol-access/append.ts";
import { appendUpdateIn, notifyOpenRooms } from "../collab/index.ts";
import { db } from "../db/index.ts";
import { instancePublishDeps } from "../protocols/publish-instance.ts";
import { rateLimit } from "../ratelimit/index.ts";
import type { ApiEnv } from "./router.ts";
import { buildOpenApiDocument } from "./openapi.ts";
import { CORE_OPERATIONS } from "./operations.ts";
import { apiWrites } from "./writes.ts";

/** The API version the document declares. */
export const API_VERSION = "1";

/** The OpenAPI document of this instance: the core operations and the routes of the active plugins. */
export function apiDocument(): Record<string, unknown> {
	return buildOpenApiDocument({
		operations: CORE_OPERATIONS,
		routes: registrations.activeRoutes(),
		version: API_VERSION,
	});
}

/** The environment the router runs in. */
export function apiEnv(): ApiEnv {
	return {
		operations: CORE_OPERATIONS,
		deps: protocolAccessDeps(),
		loadPolicy,
		verifyKey: (secret, request) => verifyApiToken(secret, request),
		limit: rateLimit,
		document: apiDocument,
		directory: () =>
			lintDirectoryFrom((point, payload) =>
				hookEngine.core.run(point, payload),
			),
		items: async (protocolId, actor) => ({
			...(await lintOccurrencesFrom(
				(point, payload) => hookEngine.core.run(point, payload),
				protocolId,
				{ kind: actor.kind, ...("id" in actor ? { id: actor.id } : {}) },
			)),
			sameDate: await sameDateProtocols(
				db(),
				await loadPolicy(),
				actor,
				protocolId,
			),
		}),
		writes: apiWrites({
			publishDeps: instancePublishDeps,
			appendToItem: (input) =>
				appendToAgendaItem(
					{
						database: db(),
						loadPolicy,
						registry: liveSyntaxRegistry,
						appendIn: appendUpdateIn,
						afterCommit: notifyOpenRooms,
					},
					input,
				),
		}),
	};
}
