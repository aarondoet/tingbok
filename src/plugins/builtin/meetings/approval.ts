/*
 * The approval of a protocol's minutes: a stored fact beside the frozen text, never a change of it. A protocol is
 * approved on a date (optionally at the protocol of that meeting), by circulation, or through an approval motion
 * of `builtin:motions` that the approval follows. The approval keeps a hash of the public text it was given for:
 * a republish with another text marks it stale.
 *
 * Every write of one protocol's approval runs under a transaction-scoped advisory lock on that protocol, so two
 * instances (an editor and a motion's event, say) never interleave their read and write. Each change that differs
 * is audited and emits `protocol.approval-changed` (metadata only) in the same transaction.
 */
import {
	ActionAbort,
	type PluginDb,
	type PluginExports,
} from "@tingbok/plugin-sdk";
import { createHash } from "node:crypto";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { approval } from "./schema.ts";
import type { ApprovalDenial, ApprovalRequest } from "./types.ts";

export type ApprovalRow = typeof approval.$inferSelect;

/** What a reader of the approval may learn: no reference text, which an editor wrote. */
export type ApprovalState =
	| { state: "unapproved"; motionId?: string }
	| {
			state: "approved";
			/** `YYYY-MM-DD`. */
			date: string;
			approvingProtocolId?: string;
			motionId?: string;
			stale: boolean;
	  }
	| { state: "circulation"; reference?: string; stale: boolean };

/** The payload of `builtin:meetings/protocol.approval-changed`. */
export interface ApprovalEvent {
	protocolId: string;
	state: "approved" | "circulation" | "stale" | "unapproved";
	date?: string;
	approvingProtocolId?: string;
}

/** What an editor (or a plugin) sets. A manual approval removes the link to a motion. */
export type ApprovalChange =
	| { kind: "meeting"; date: string; approvingProtocolId?: string }
	| { kind: "circulation"; reference?: string }
	| { kind: "motion"; motionId: string }
	| { kind: "none" };

/** What the approval reads from the host. */
export interface ApprovalPorts {
	db: PluginDb;
	/** The public text of a protocol (the frozen one once published); undefined when the protocol is gone. */
	publicText(protocolId: string): Promise<string | undefined>;
	/** The motions plugin, when it runs. */
	motions():
		| Pick<NonNullable<PluginExports["builtin:motions"]>, "decisionOf">
		| undefined;
	/** The first reason another plugin gives against an approval. */
	refusalOf(request: ApprovalRequest): Promise<ApprovalDenial | undefined>;
	emit(tx: PluginDb, event: ApprovalEvent): Promise<void>;
	audit(
		tx: PluginDb,
		entry: {
			action: string;
			subject: string;
			data: Record<string, unknown>;
		},
	): Promise<void>;
}

export { APPROVAL_REFERENCE_MAX } from "./approval-limits.ts";

/** The audit action of every change of an approval. */
export const APPROVAL_AUDIT = "approval.changed";

/** The SHA-256 of a text, hex. */
export function textHash(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** The state a stored row (or none) stands for. */
export function stateOf(row: ApprovalRow | undefined): ApprovalState {
	if (row?.kind === "meeting") {
		return {
			state: "approved",
			date: row.approvedOn!,
			...(row.approvingProtocolId === null
				? {}
				: { approvingProtocolId: row.approvingProtocolId }),
			...(row.motionId === null ? {} : { motionId: row.motionId }),
			stale: row.stale,
		};
	}
	if (row?.kind === "circulation") {
		return {
			state: "circulation",
			...(row.reference === null ? {} : { reference: row.reference }),
			stale: row.stale,
		};
	}
	return {
		state: "unapproved",
		...(row?.motionId == null ? {} : { motionId: row.motionId }),
	};
}

/** The event a state announces: stale approvals are announced as `stale`, with their date. */
export function eventOf(
	protocolId: string,
	state: ApprovalState,
): ApprovalEvent {
	if (state.state === "unapproved") return { protocolId, state: "unapproved" };
	const date =
		state.state === "approved"
			? {
					date: state.date,
					...(state.approvingProtocolId === undefined
						? {}
						: { approvingProtocolId: state.approvingProtocolId }),
				}
			: {};
	return { protocolId, state: state.stale ? "stale" : state.state, ...date };
}

/** The stored row of a protocol, if any. */
export async function readApproval(
	db: PluginDb,
	protocolId: string,
): Promise<ApprovalRow | undefined> {
	const [row] = await db
		.select()
		.from(approval)
		.where(eq(approval.protocolId, protocolId));
	return row;
}

/** Holds the protocol's approval for the rest of the transaction. */
async function lock(tx: PluginDb, protocolId: string): Promise<void> {
	// raw-sql: a transaction-scoped advisory lock per protocol; Drizzle has no helper for it.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext(${`builtin:meetings/approval:${protocolId}`}))`,
	);
}

/** The columns a row holds besides its key; `undefined` means no row. */
type Values = Omit<ApprovalRow, "protocolId">;

/** A row's values without its key. */
function valuesOf(row: ApprovalRow): Values {
	return {
		kind: row.kind,
		approvedOn: row.approvedOn,
		approvingProtocolId: row.approvingProtocolId,
		reference: row.reference,
		motionId: row.motionId,
		textHash: row.textHash,
		stale: row.stale,
	};
}

const EMPTY: Values = {
	kind: null,
	approvedOn: null,
	approvingProtocolId: null,
	reference: null,
	motionId: null,
	textHash: null,
	stale: false,
};

/**
 * Writes the new values of a protocol's approval (a row without approval and without a motion is removed), and
 * audits and announces what differs. Runs under the protocol's lock.
 */
async function write(
	ports: ApprovalPorts,
	tx: PluginDb,
	protocolId: string,
	before: ApprovalRow | undefined,
	next: Values,
): Promise<ApprovalState> {
	const after: ApprovalRow | undefined =
		next.kind === null && next.motionId === null
			? undefined
			: { protocolId, ...next };
	const same = JSON.stringify(before ?? null) === JSON.stringify(after ?? null);
	if (after === undefined) {
		await tx.delete(approval).where(eq(approval.protocolId, protocolId));
	} else {
		await tx
			.insert(approval)
			.values(after)
			.onConflictDoUpdate({ target: approval.protocolId, set: next });
	}
	const state = stateOf(after);
	if (same) return state;
	await ports.audit(tx, {
		action: APPROVAL_AUDIT,
		subject: protocolId,
		data: { ...state },
	});
	const event = eventOf(protocolId, state);
	if (
		JSON.stringify(eventOf(protocolId, stateOf(before))) !==
		JSON.stringify(event)
	) {
		await ports.emit(tx, event);
	}
	return state;
}

/** What another plugin has against the new values, when they approve something that was not approved like this. */
async function denialOf(
	ports: ApprovalPorts,
	protocolId: string,
	by: ApprovalRequest["by"],
	before: ApprovalRow | undefined,
	next: Values,
): Promise<ApprovalDenial | undefined> {
	if (next.kind === null) return undefined;
	if (before && JSON.stringify(valuesOf(before)) === JSON.stringify(next)) {
		return undefined;
	}
	return ports.refusalOf(requestOf(protocolId, by, next));
}

/** An approval as `protocol.before-approve` describes it. */
function requestOf(
	protocolId: string,
	by: ApprovalRequest["by"],
	next: Values,
): ApprovalRequest {
	return {
		protocolId,
		by,
		kind: next.kind as ApprovalRequest["kind"],
		...(next.approvedOn === null ? {} : { date: next.approvedOn }),
		...(next.approvingProtocolId === null
			? {}
			: { approvingProtocolId: next.approvingProtocolId }),
		...(next.motionId === null ? {} : { motionId: next.motionId }),
	};
}

/**
 * Why the minutes are not approved although their approval motion is accepted: what another plugin has against it.
 */
export async function refusedMotion(
	ports: ApprovalPorts,
	protocolId: string,
	row: ApprovalRow | undefined,
): Promise<ApprovalDenial | undefined> {
	if (row?.kind !== null || row.motionId === null) return undefined;
	const next = await followed(ports, protocolId, row.motionId, row);
	return denialOf(ports, protocolId, "motion", row, next);
}

/** The values of an approval that follows `motionId`, from the motion's decision. */
async function followed(
	ports: ApprovalPorts,
	protocolId: string,
	motionId: string,
	before: ApprovalRow | undefined,
): Promise<Values> {
	const decision = await ports.motions()?.decisionOf(motionId);
	if (decision?.status !== "accepted") return { ...EMPTY, motionId };
	// The same decision keeps its hash and staleness; a new one approves the text as it is now.
	if (
		before?.kind === "meeting" &&
		before.motionId === motionId &&
		before.approvedOn === decision.date &&
		before.approvingProtocolId === decision.protocolId
	) {
		return valuesOf(before);
	}
	return {
		...EMPTY,
		kind: "meeting",
		approvedOn: decision.date,
		approvingProtocolId: decision.protocolId,
		motionId,
		textHash: await hashOf(ports, protocolId),
	};
}

async function hashOf(
	ports: ApprovalPorts,
	protocolId: string,
): Promise<string> {
	return textHash((await ports.publicText(protocolId)) ?? "");
}

/**
 * Sets a protocol's approval, in the caller's transaction (an action's). The caller checks the rights and that the
 * protocol is published. Throws the reason of a plugin that objects.
 */
export async function setApproval(
	ports: ApprovalPorts,
	tx: PluginDb,
	input: {
		protocolId: string;
		change: ApprovalChange;
		by: ApprovalRequest["by"];
	},
): Promise<ApprovalState> {
	const { protocolId, change, by } = input;
	await lock(tx, protocolId);
	const before = await readApproval(tx, protocolId);
	let next: Values;
	switch (change.kind) {
		case "none":
			next = EMPTY;
			break;
		case "motion":
			next = await followed(ports, protocolId, change.motionId, before);
			break;
		case "meeting":
			next = {
				...EMPTY,
				kind: "meeting",
				approvedOn: change.date,
				approvingProtocolId: change.approvingProtocolId ?? null,
				textHash: await hashOf(ports, protocolId),
			};
			break;
		case "circulation":
			next = {
				...EMPTY,
				kind: "circulation",
				reference: change.reference ?? null,
				textHash: await hashOf(ports, protocolId),
			};
			break;
	}
	const denial = await denialOf(ports, protocolId, by, before, next);
	if (denial !== undefined) throw new ActionAbort(denial.reason);
	return write(ports, tx, protocolId, before, next);
}

/**
 * Changes the approvals that match `where`, each under its protocol's lock, in one transaction. The candidates
 * are locked in a fixed order and read again, so a row that changed meanwhile is judged as it is now.
 */
async function eachLocked(
	ports: ApprovalPorts,
	where: SQL,
	change: (tx: PluginDb, before: ApprovalRow) => Promise<void>,
): Promise<void> {
	await ports.db.transaction(async (tx) => {
		const candidates = await tx
			.select({ protocolId: approval.protocolId })
			.from(approval)
			.where(where);
		const ids = candidates.map((row) => row.protocolId).sort();
		for (const id of ids) await lock(tx, id);
		const rows = await tx
			.select()
			.from(approval)
			.where(and(inArray(approval.protocolId, ids), where));
		for (const before of rows) await change(tx, before);
	});
}

/** Brings the approvals that follow the given motions up to date with their decisions (a deleted motion: none). */
export async function followMotions(
	ports: ApprovalPorts,
	motionIds: readonly string[],
): Promise<void> {
	await eachLocked(
		ports,
		inArray(approval.motionId, [...motionIds]),
		async (tx, before) => {
			const next = await followed(
				ports,
				before.protocolId,
				before.motionId!,
				before,
			);
			// With an objection the minutes wait: the link stays, and the panel shows the reason.
			const { protocolId, motionId } = before;
			const denial = await denialOf(ports, protocolId, "motion", before, next);
			await write(
				ports,
				tx,
				protocolId,
				before,
				denial === undefined ? next : { ...EMPTY, motionId },
			);
		},
	);
}

/** After a publish: an approval of another public text becomes stale, and one of this text is current again. */
export async function checkRepublished(
	ports: ApprovalPorts,
	protocolId: string,
): Promise<void> {
	await ports.db.transaction(async (tx) => {
		await lock(tx, protocolId);
		const before = await readApproval(tx, protocolId);
		if (before?.kind == null) return;
		const stale = (await hashOf(ports, protocolId)) !== before.textHash;
		await write(ports, tx, protocolId, before, { ...valuesOf(before), stale });
	});
}

/** A deleted protocol loses its approval, and approvals at it keep their date without the link. */
export async function forgetProtocol(
	ports: ApprovalPorts,
	protocolId: string,
): Promise<void> {
	await ports.db.transaction(async (tx) => {
		await lock(tx, protocolId);
		await tx.delete(approval).where(eq(approval.protocolId, protocolId));
	});
	await eachLocked(
		ports,
		eq(approval.approvingProtocolId, protocolId),
		async (tx, before) => {
			await write(ports, tx, before.protocolId, before, {
				...valuesOf(before),
				approvingProtocolId: null,
			});
		},
	);
}
