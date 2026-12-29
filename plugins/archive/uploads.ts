/*
 * The files on their way to the archive. A file is written down once for each target and content; its job sends it. An
 * attempt first claims the file for a while, so of several instances one sends it, and when that one stops in between,
 * a job that waits until the claim ends goes on.
 */
import type {
	OutboundHttp,
	PluginDb,
	ProtocolSummary,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, count, eq, inArray, lte, ne } from "drizzle-orm";
import type { Files } from "./files.ts";
import { fill, pathOf, valuesOf } from "./patterns.ts";
import { refusalOf } from "./refusal.ts";
import { entry, type Target, target, upload } from "./schema.ts";
import { type Access, type Delivered, serviceOf } from "./services.ts";
import type { Moment } from "./types.ts";

/** A file is tried once and eight times again, within about two hours. */
export const ATTEMPTS_MAX = 9;
const FIRST_PAUSE = 30;
const LONGEST_PAUSE = 3600;
/** How long an attempt may take before another one starts. It makes several requests of up to a minute. */
const CLAIM = { minutes: 15 };

export type UploadDeps = {
	db: PluginDb;
	now: () => Temporal.Instant;
	newId: () => string;
	http: OutboundHttp;
	files: Pick<Files, "fileOf">;
	protocolOf: (protocolId: string) => Promise<ProtocolSummary | undefined>;
	typeName: (typeId: string) => Promise<string>;
	/** The target with its secret opened. */
	open: (target: Target) => Access;
	/** Queues the job that sends a file, to start at an instant. */
	enqueue: (id: string, at: Temporal.Instant) => Promise<void>;
	/** Tells the administrators that a target takes no files any more. */
	warn: (target: Target) => Promise<void>;
	log: (details: Record<string, unknown>, message: string) => void;
};

export const isoOf = (instant: Temporal.Instant): string =>
	instant.toString({ smallestUnit: "millisecond" });

/** The pause after an attempt, longer each time, and at least what the service asked for. */
export function pauseAfter(attempts: number, waitSeconds = 0): number {
	const own = FIRST_PAUSE * 2 ** (attempts - 1);
	return Math.min(LONGEST_PAUSE, Math.max(own, Math.ceil(waitSeconds)));
}

const isOf = (targetId: string, protocolId: string) =>
	and(eq(upload.targetId, targetId), eq(upload.protocolId, protocolId));

/** The entry of a protocol in a target. The first call decides its path; another protocol never gets the same. */
async function entryOf(
	{ db, typeName }: UploadDeps,
	{ id: targetId, folder, file, kind }: Target,
	{ id: protocolId, typeId, date, slug }: ProtocolSummary,
): Promise<void> {
	const values = valuesOf({
		type: await typeName(typeId),
		date: Temporal.PlainDate.from(date).toString(),
		slug,
	});
	const base =
		kind === "webdav"
			? pathOf({ folder, file }, values)
			: fill(file, values) || slug;
	// The slug tells two protocols of one name apart, and the ID those whose name holds the slug of the other.
	for (const name of [
		base,
		`${base} (${slug})`,
		`${base} (${slug}, ${protocolId})`,
	]) {
		await db
			.insert(entry)
			.values({ targetId, protocolId, base: name })
			.onConflictDoNothing();
		const mine = await db
			.select({ base: entry.base })
			.from(entry)
			.where(
				and(eq(entry.targetId, targetId), eq(entry.protocolId, protocolId)),
			);
		if (mine.length > 0) return;
	}
}

/**
 * Writes down the file of a protocol for a target and queues its job. Answers whether the protocol is that far. A file
 * that was sent before is sent again only with `again`, which puts it back when it is gone.
 */
export async function queueFile(
	deps: UploadDeps,
	{
		to,
		protocol,
		moment,
		again = false,
	}: {
		to: Target;
		protocol: ProtocolSummary;
		moment: Moment;
		again?: boolean;
	},
): Promise<boolean> {
	const file = await deps.files.fileOf(protocol, {
		moment,
		version: to.version,
	});
	if (file === undefined) return false;
	const { db } = deps;
	const protocolId = protocol.id;
	const { hash } = file;
	await entryOf(deps, to, protocol);
	// An earlier file that never arrived cannot be sent any more: it is no longer the one that is published.
	await db
		.delete(upload)
		.where(
			and(
				isOf(to.id, protocolId),
				ne(upload.hash, hash),
				ne(upload.state, "sent"),
			),
		);
	const now = deps.now();
	const fresh = {
		moment,
		version: to.version,
		publishedAt: isoOf(protocol.publishedAt!),
		state: "queued" as const,
		attempts: 0,
		dueAt: isoOf(now),
	};
	await db
		.insert(upload)
		.values({
			id: deps.newId(),
			targetId: to.id,
			protocolId,
			hash,
			createdAt: isoOf(now),
			...fresh,
		})
		.onConflictDoUpdate({
			target: [upload.targetId, upload.protocolId, upload.hash],
			set: { ...fresh, lastError: null, task: null },
			setWhere: inArray(upload.state, again ? ["sent", "failed"] : ["failed"]),
		});
	// Also one that an earlier delivery wrote without getting to its job. A job too many finds nothing to do.
	const [waiting] = await db
		.select({ id: upload.id })
		.from(upload)
		.where(
			and(
				isOf(to.id, protocolId),
				eq(upload.hash, hash),
				eq(upload.state, "queued"),
				eq(upload.attempts, 0),
			),
		);
	if (waiting !== undefined) await deps.enqueue(waiting.id, now);
	return true;
}

/** Makes one attempt to send a file that is due. */
export async function sendFile(deps: UploadDeps, id: string): Promise<void> {
	const { db } = deps;
	const now = deps.now();
	const [found] = await db
		.select()
		.from(upload)
		.innerJoin(target, eq(target.id, upload.targetId))
		.innerJoin(
			entry,
			and(
				eq(entry.targetId, upload.targetId),
				eq(entry.protocolId, upload.protocolId),
			),
		)
		.where(
			and(
				eq(upload.id, id),
				eq(upload.state, "queued"),
				lte(upload.dueAt, isoOf(now)),
			),
		);
	if (found === undefined) return;
	const { protocolId } = found.upload;
	const attempts = found.upload.attempts + 1;
	const until = now.add(CLAIM);
	// The number of attempts names the attempt: of two that read the same file one wins.
	const claimed = await db
		.update(upload)
		.set({ attempts, dueAt: isoOf(until) })
		.where(
			and(
				eq(upload.id, id),
				eq(upload.state, "queued"),
				eq(upload.attempts, attempts - 1),
			),
		)
		.returning({ id: upload.id });
	if (claimed.length === 0) return;
	await deps.enqueue(id, until);

	const own = and(eq(upload.id, id), eq(upload.attempts, attempts));
	const protocol = await deps.protocolOf(protocolId);
	const file =
		protocol &&
		(await deps.files.fileOf(protocol, {
			moment: found.upload.moment,
			version: found.target.version,
		}));
	if (file?.hash !== found.upload.hash) {
		// Unpublished or published anew in the meantime. The new file has a row of its own.
		await db.delete(upload).where(own);
		return;
	}

	const values = valuesOf({
		type: await deps.typeName(protocol!.typeId),
		date: Temporal.PlainDate.from(protocol!.date).toString(),
		slug: protocol!.slug,
	});
	const [sent] = await db
		.select({ earlier: count() })
		.from(upload)
		.where(
			and(
				isOf(found.target.id, protocolId),
				ne(upload.id, id),
				eq(upload.state, "sent"),
			),
		);
	let delivered: Delivered;
	try {
		delivered = await serviceOf(deps.http, deps.open(found.target)).deliver({
			bytes: file.bytes,
			base: found.entry.base,
			date: values.date,
			correction: found.target.correction,
			tags: [
				...new Set(found.target.tags.map((tag) => fill(tag, values))),
			].filter((tag) => tag !== ""),
			correspondent: fill(found.target.correspondent, values),
			documentType: fill(found.target.documentType, values),
			current: found.entry.current,
			place: found.upload.place,
			task: found.upload.task,
			earlier: sent!.earlier,
		});
	} catch (error) {
		const { problem, waitSeconds } = refusalOf(error);
		deps.log(
			{ target: found.target.name, protocolId, problem, attempts },
			"A protocol could not be archived",
		);
		await postpone(deps, {
			row: found,
			attempts,
			set: { lastError: problem, task: null },
			...(waitSeconds === undefined ? {} : { waitSeconds }),
		});
		return;
	}
	if ("task" in delivered) {
		await postpone(deps, {
			row: found,
			attempts,
			set: { lastError: "processing", task: delivered.task },
		});
		return;
	}
	const { place } = delivered;
	await db.transaction(async (tx) => {
		const done = await tx
			.update(upload)
			.set({
				state: "sent",
				place,
				sentAt: isoOf(deps.now()),
				lastError: null,
				task: null,
			})
			.where(own)
			.returning({ id: upload.id });
		if (done.length === 0) return;
		await tx
			.update(entry)
			.set({ current: place })
			.where(
				and(
					eq(entry.targetId, found.target.id),
					eq(entry.protocolId, protocolId),
				),
			);
		await tx
			.update(target)
			.set({
				isFailing: false,
				recoveries: found.target.recoveries + 1,
			})
			.where(and(eq(target.id, found.target.id), eq(target.isFailing, true)));
	});
}

/** Tries a file again later, or gives up after the last attempt and tells the administrators. */
async function postpone(
	deps: UploadDeps,
	{
		row,
		attempts,
		set,
		waitSeconds,
	}: {
		row: { upload: { id: string }; target: Target };
		attempts: number;
		set: { lastError: string; task: string | null };
		waitSeconds?: number;
	},
): Promise<void> {
	const { id } = row.upload;
	const last = attempts >= ATTEMPTS_MAX;
	const next = deps.now().add({ seconds: pauseAfter(attempts, waitSeconds) });
	if (last && !row.target.isFailing) {
		// First the mail: should this attempt end here, the next one asks for the same mail, which goes out once.
		await deps.warn(row.target);
		await deps.db
			.update(target)
			.set({ isFailing: true })
			.where(eq(target.id, row.target.id));
	}
	await deps.db
		.update(upload)
		.set({ ...set, state: last ? "failed" : "queued", dueAt: isoOf(next) })
		.where(and(eq(upload.id, id), eq(upload.attempts, attempts)));
	if (!last) await deps.enqueue(id, next);
}

/** Queues the failed files of a target again, with all their attempts. Answers how many. */
export async function retryFailed(
	deps: Pick<UploadDeps, "db" | "now" | "enqueue">,
	targetId: string,
): Promise<number> {
	const now = deps.now();
	const again = await deps.db
		.update(upload)
		.set({ state: "queued", attempts: 0, dueAt: isoOf(now) })
		.where(and(eq(upload.targetId, targetId), eq(upload.state, "failed")))
		.returning({ id: upload.id });
	for (const { id } of again) await deps.enqueue(id, now);
	return again.length;
}

/** Forgets the files of a protocol that did not arrive, such as after its publication ended. */
export const dropWaiting = (db: PluginDb, protocolId: string) =>
	db
		.delete(upload)
		.where(and(eq(upload.protocolId, protocolId), ne(upload.state, "sent")));

/** Forgets everything about a protocol. Its files stay in the archive. */
export const forgetProtocol = (db: PluginDb, protocolId: string) =>
	db.delete(entry).where(eq(entry.protocolId, protocolId));

/** Forgets what was sent to a target. The files stay where they are. */
export const forgetTarget = (db: PluginDb, targetId: string) =>
	db.delete(entry).where(eq(entry.targetId, targetId));
