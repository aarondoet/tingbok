/*
 * The writes of the REST API wired to the instance (SPEC §10.7). Each write runs through the module that
 * owns it: appends through the collaboration write path (`protocol-access/append.ts`), publishing through
 * the publish flow of the UI (`protocols/publish.ts`, with the same lint gate). The key is the actor; a
 * write is audited with the key's id, never a user.
 */
import type { AuditRequest } from "../audit/log.ts";
import { raise } from "../errors.ts";
import type { Actor } from "../permissions/types.ts";
import { publishProtocol, type PublishDeps } from "../protocols/publish.ts";
import type { ApiWrites } from "./operations.ts";

/** The publish flow's dependencies for a request in a locale (`instancePublishDeps`). */
export type PublishFromApiDeps = {
	publishDeps(locale: string): Promise<PublishDeps>;
};

/**
 * Publishes a draft at the version the key names. Only an API key may publish (the audit records the key
 * as the actor); the publish flow refuses a version that moved on, a protocol that is not a draft and
 * blocking diagnostics with its own typed errors.
 */
export async function publishFromApi(
	deps: PublishFromApiDeps,
	input: {
		protocolId: string;
		version: number;
		actor: Actor;
		auditRequest: AuditRequest;
		locale: string;
	},
): Promise<void> {
	if (input.actor.kind !== "token") raise("unauthenticated");
	await publishProtocol(
		await deps.publishDeps(input.locale),
		input.protocolId,
		{
			actor: { kind: "token", id: input.actor.id },
			request: input.auditRequest,
			expectedVersion: input.version,
		},
	);
}

/** The API's writes for the given dependencies. */
export function apiWrites(
	deps: PublishFromApiDeps & {
		appendToItem: ApiWrites["appendToItem"];
	},
): ApiWrites {
	return {
		appendToItem: deps.appendToItem,
		publish: (input) => publishFromApi(deps, input),
	};
}
