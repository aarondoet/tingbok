/*
 * What happens to the protocols that need signatures. A request is made when a protocol is published, opens once the
 * minutes are approved (when the meeting type asks for that), and is void as soon as its publication ends. Every step
 * looks at the protocol as it is now, so it does not matter how often or in which order the steps are asked for.
 */
import type {
	EventHandle,
	PluginDb,
	ProtocolSummary,
	ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, desc, eq, exists, isNotNull, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { removeCopies } from "./files.ts";
import {
	attempt,
	type Request,
	request,
	type Signature,
	signature,
	type TypeSettings,
	typeSettings,
} from "./schema.ts";
import { instantText } from "./times.ts";
import type { Version } from "./types.ts";

type Context = Pick<
	ServerContext,
	"asSystem" | "db" | "logger" | "plugins" | "protocols" | "storage"
>;
type Event = EventHandle<{ protocolId: string; typeId: string }>;

export const sha256 = (bytes: Uint8Array): string =>
	createHash("sha256").update(bytes).digest("hex");

/** Whether a request is about the publication of a protocol as it is now. */
export const isCurrent = (
	row: Request,
	summary: ProtocolSummary | undefined,
): summary is ProtocolSummary =>
	row.voidedAt === null &&
	summary?.status === "published" &&
	summary.publishedAt?.toString() === row.publishedAt;

export function createRequests(
	ctx: Context,
	{ now, requested }: { now: () => Temporal.Instant; requested: Event },
) {
	/** The file kept when a protocol was published; undefined when there is none. */
	const stored = async (
		protocolId: string,
		version: Version,
	): Promise<Uint8Array | undefined> => {
		const file = await ctx.asSystem(() =>
			ctx.protocols.exportPdf({ protocolId, version }),
		);
		return file?.stored === true ? file.bytes : undefined;
	};

	/** The request a protocol has now; with `lock` it stays as it is until the transaction ends. */
	const active = async (
		db: PluginDb,
		protocolId: string,
		{ lock = false }: { lock?: boolean } = {},
	): Promise<Request | undefined> => {
		const query = db
			.select()
			.from(request)
			.where(and(eq(request.protocolId, protocolId), isNull(request.voidedAt)));
		const [row] = await (lock ? query.for("update") : query);
		return row;
	};

	const signaturesOf = (
		db: PluginDb,
		requestId: string,
	): Promise<Signature[]> =>
		db
			.select()
			.from(signature)
			.where(eq(signature.requestId, requestId))
			.orderBy(asc(signature.at), asc(signature.id));

	/** The last void request of a protocol that somebody had signed. */
	const lastVoid = async (
		db: PluginDb,
		protocolId: string,
	): Promise<Request | undefined> => {
		const [row] = await db
			.select()
			.from(request)
			.where(
				and(
					eq(request.protocolId, protocolId),
					isNotNull(request.voidedAt),
					exists(
						db
							.select({ id: signature.id })
							.from(signature)
							.where(eq(signature.requestId, request.id)),
					),
				),
			)
			.orderBy(desc(request.voidedAt))
			.limit(1);
		return row;
	};

	const settingsOf = async (
		db: PluginDb,
		typeId: string,
	): Promise<TypeSettings | undefined> => {
		const [row] = await db
			.select()
			.from(typeSettings)
			.where(eq(typeSettings.typeId, typeId));
		return row;
	};

	/** Whether a request can be signed as far as the approval of the minutes goes. */
	const isApproved = async (
		row: Pick<Request, "needsApproval" | "protocolId">,
	): Promise<boolean> => {
		const meetings = ctx.plugins.get("builtin:meetings");
		// Without the plugin that knows approvals nothing could ever be signed.
		if (!row.needsApproval || meetings === undefined) return true;
		const approval = await ctx.asSystem(() =>
			meetings.approvalOf(row.protocolId),
		);
		return (
			approval !== undefined &&
			approval.state !== "unapproved" &&
			approval.stale !== true
		);
	};

	/** Deletes a request that nobody signed. */
	const drop = async (db: PluginDb, { id }: Request) => {
		await db.delete(request).where(eq(request.id, id));
		await removeCopies(ctx.storage, id);
	};

	/** What browsers were about to sign does not count any more. */
	const dropAttempts = async (db: PluginDb, { id }: Request) => {
		await db.delete(attempt).where(eq(attempt.requestId, id));
	};

	/** Ends a request whose publication is over. Nobody needs the record of one that nobody signed. */
	const end = async (db: PluginDb, row: Request) => {
		const signed = await signaturesOf(db, row.id);
		if (signed.length === 0) return drop(db, row);
		await dropAttempts(db, row);
		await db
			.update(request)
			.set({ voidedAt: instantText(now()) })
			.where(eq(request.id, row.id));
	};

	const begin = async (
		db: PluginDb,
		summary: ProtocolSummary,
		{ always }: { always: boolean },
	): Promise<void> => {
		const settings = await settingsOf(db, summary.typeId);
		if (settings === undefined || settings.since === null) return;
		const publishedAt = summary.publishedAt!;
		const isNew = Temporal.Instant.compare(publishedAt, settings.since) >= 0;
		if (!isNew && !always) return;
		const publicFile = await stored(summary.id, "public");
		const internalFile = summary.hasInternal
			? await stored(summary.id, "internal")
			: undefined;
		if (
			publicFile === undefined ||
			(summary.hasInternal && internalFile === undefined)
		) {
			ctx.logger.warn(
				{ protocolId: summary.id },
				"A published protocol cannot be signed: its stored PDF is missing",
			);
			return;
		}
		const type = await ctx.asSystem(() =>
			ctx.protocols.getType(summary.typeId),
		);
		await db
			.insert(request)
			.values({
				id: crypto.randomUUID(),
				protocolId: summary.id,
				typeId: summary.typeId,
				typeName: type!.name,
				date: Temporal.PlainDate.from(summary.date).toString(),
				publishedAt: publishedAt.toString(),
				publicHash: sha256(publicFile),
				internalHash: internalFile === undefined ? null : sha256(internalFile),
				roles: settings.roles,
				level: settings.level,
				needsApproval: settings.needsApproval,
				createdAt: instantText(now()),
			})
			// Another instance was faster.
			.onConflictDoNothing();
	};

	/**
	 * Brings the request of a protocol up to date. `begin` says whether a protocol without one gets one: `new` when it
	 * was published since its meeting type has roles, `always` when an editor asked for it.
	 */
	const settle = async (
		db: PluginDb,
		protocolId: string,
		{ begin: wanted = "never" }: { begin?: "never" | "new" | "always" } = {},
	): Promise<Request | undefined> => {
		const summary = await ctx.asSystem(() => ctx.protocols.get(protocolId));
		let row = await active(db, protocolId, { lock: true });
		if (row !== undefined && !isCurrent(row, summary)) {
			await end(db, row);
			row = undefined;
		}
		if (summary?.status !== "published") return undefined;
		if (row === undefined && wanted !== "never") {
			await begin(db, summary, { always: wanted === "always" });
			row = await active(db, protocolId, { lock: true });
		}
		if (row === undefined) return undefined;
		if (row.openedAt === null && (await isApproved(row))) {
			const openedAt = instantText(now());
			await db.update(request).set({ openedAt }).where(eq(request.id, row.id));
			await requested.emit(db, { protocolId, typeId: row.typeId });
			return { ...row, openedAt };
		}
		return row;
	};

	/**
	 * The roles of a meeting type changed. The protocols nobody has signed yet need the new ones; a protocol with a
	 * signature keeps those it had. Answers the protocols whose signers may be others now.
	 */
	const adopt = async (db: PluginDb, typeId: string): Promise<string[]> => {
		const settings = await settingsOf(db, typeId);
		const waiting = await db
			.select()
			.from(request)
			.where(
				and(
					eq(request.typeId, typeId),
					isNull(request.voidedAt),
					isNull(request.signedAt),
				),
			)
			.for("update");
		const changed: string[] = [];
		for (const row of waiting) {
			if ((await signaturesOf(db, row.id)).length > 0) continue;
			if (settings === undefined || settings.since === null) {
				await drop(db, row);
				continue;
			}
			await dropAttempts(db, row);
			const { roles, level, needsApproval } = settings;
			await db
				.update(request)
				// The page for the signatures names the roles, so it is made anew.
				.set({ roles, level, needsApproval, copyId: null })
				.where(eq(request.id, row.id));
			changed.push(row.protocolId);
		}
		return changed;
	};

	return {
		active,
		adopt,
		dropAttempts,
		isApproved,
		lastVoid,
		settingsOf,
		settle,
		signaturesOf,
		stored,
	};
}
export type Requests = ReturnType<typeof createRequests>;
