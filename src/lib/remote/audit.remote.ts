import { verifyAuditChain } from "#lib/server/audit/chain.ts";
import { db } from "#lib/server/db/index.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { VerifyAudit } from "./audit.schema.ts";

/**
 * Recomputes the audit log's hash chain (`core:audit.read`). It only reads, so it runs without a
 * transaction of its own; the verification reads one consistent snapshot.
 */
export const verifyAudit = remoteForm(
	VerifyAudit,
	{ permission: "core:audit.read", write: false },
	() => verifyAuditChain(db()),
);
