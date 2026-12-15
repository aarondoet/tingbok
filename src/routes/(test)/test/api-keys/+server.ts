import { error, json } from "@sveltejs/kit";
import {
	createApiKey,
	type KeyCheck,
	revokeApiKey,
	verifyApiKey,
} from "#lib/server/api-keys/service.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const REQUEST = { ip: "192.0.2.9", userAgent: "multi-instance" };

/**
 * Test-only. `?op=create&userId=…&expiresInSeconds=…` creates a key holding `core:protocol.read` (the
 * expiry may be negative, for a key that has already expired); `?op=verify` answers 200 with the
 * actor when the bearer token is an active key, 401 otherwise; `?op=revoke&id=…&userId=…` revokes a
 * key. The multi-instance test uses them to see one database's keys on every instance.
 */
async function handle(url: URL, request: Request) {
	const op = url.searchParams.get("op");
	switch (op) {
		case "create": {
			const seconds = url.searchParams.get("expiresInSeconds");
			const created = await transaction((tx) =>
				createApiKey(tx, {
					name: "Multi-instance",
					scopes: ["core:protocol.read"],
					expiresAt:
						seconds === null
							? null
							: Temporal.Now.instant().add({ seconds: Number(seconds) }),
					userId: url.searchParams.get("userId")!,
					request: REQUEST,
				}),
			);
			return json({ ...created, marker: MARKER });
		}
		case "verify": {
			const bearer = /^bearer +(\S+)$/i.exec(
				request.headers.get("authorization") ?? "",
			)?.[1];
			const check: KeyCheck =
				bearer === undefined
					? { kind: "refused" }
					: await verifyApiKey(db(), bearer, REQUEST);
			if (check.kind === "limited")
				return json(
					{ accepted: false, limited: true, marker: MARKER },
					{
						status: 429,
						headers: { "retry-after": String(check.retryAfterSeconds) },
					},
				);
			return json(
				{ accepted: check.kind === "accepted", marker: MARKER },
				{ status: check.kind === "accepted" ? 200 : 401 },
			);
		}
		case "revoke": {
			const revoked = await transaction((tx) =>
				revokeApiKey(tx, {
					keyId: url.searchParams.get("id")!,
					userId: url.searchParams.get("userId")!,
					request: REQUEST,
				}),
			);
			return json({ revoked, marker: MARKER });
		}
		default:
			error(400, "Unknown operation");
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url, request }) =>
	__TEST_ROUTES__ ? handle(url, request) : error(404);
