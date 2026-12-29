/*
 * Signing with a certificate, in two halves. First the server certifies the key that a browser made for this signature,
 * and says what to sign. Then the browser sends its signatures, and the server puts them into new copies of the
 * protocol, each with a timestamp. The key never leaves the browser, and nothing is signed without it.
 */
import {
	ActionAbort,
	type PluginDb,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq } from "drizzle-orm";
import {
	type Authority,
	certify,
	hasIssued,
	isValidAt,
	readAuthority,
	readPublicKey,
	readSignature,
} from "./authority.ts";
import {
	addSignature,
	dataToSign,
	finishCopy,
	type Signer,
	startCopy,
} from "./certified-copy.ts";
import { copyKey, versionsOf } from "./files.ts";
import { m } from "./i18n.gen.js";
import { ROOT_PATH } from "./paths.ts";
import { type Requests, sha256 } from "./requests.ts";
import { createRevocation } from "./revocation.ts";
import { type Attempt, attempt, type Request, request } from "./schema.ts";
import type { Problem, Signing } from "./signing.ts";
import { instantText } from "./times.ts";
import { createTimestamps, TimestampServiceError } from "./timestamps.ts";
import type { CertificateState, Version } from "./types.ts";

/** How long a browser may take. Shorter than its certificate is valid. */
const ATTEMPT_FOR = Temporal.Duration.from({ minutes: 5 });

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
	new Uint8Array(Buffer.from(text, "base64"));
const toBase64 = (bytes: Uint8Array): string =>
	Buffer.from(bytes).toString("base64");

/** What the operator gave the instance for signatures with certificates. */
export interface CertificateSettings {
	authority: string | undefined;
	timestampUrl: string | undefined;
	timestampAuthorization: string | undefined;
}

export function createCertificates(
	ctx: ServerContext,
	{
		settings,
		requests,
		signing,
		now,
	}: {
		settings: CertificateSettings;
		requests: Requests;
		signing: Signing;
		now: () => Temporal.Instant;
	},
) {
	const { timestampUrl, timestampAuthorization } = settings;
	let authority: Authority | undefined;
	if (settings.authority !== undefined) {
		try {
			authority = readAuthority(settings.authority);
		} catch (error) {
			// The message says what is wrong, and nothing of what the secret holds.
			ctx.logger.error(
				{ reason: (error as Error).message },
				"SIGNATURES_CA cannot be used, so nobody can sign with a certificate",
			);
		}
	}
	const timestampAuthority =
		timestampUrl === undefined
			? undefined
			: createTimestamps(ctx.http, {
					url: timestampUrl,
					authorization: timestampAuthorization,
					now,
				});

	const state = (): { state: CertificateState; until?: string } => {
		if (settings.authority === undefined || timestampUrl === undefined) {
			return { state: "missing" };
		}
		if (authority === undefined) return { state: "broken" };
		return {
			state: isValidAt(authority, now()) ? "ready" : "expired",
			until: authority.notAfter
				.toZonedDateTimeISO("UTC")
				.toPlainDate()
				.toString(),
		};
	};

	/** What signing needs, when all of it is there. */
	const usable = () =>
		state().state === "ready"
			? { authority: authority!, timestampAuthority: timestampAuthority! }
			: undefined;

	const read = async (row: Request, version: Version): Promise<Uint8Array> => {
		const file = await ctx.storage.get(copyKey(row, version));
		if (file === undefined) {
			throw new Error("A copy that is being signed is missing");
		}
		return file;
	};
	const write = (
		row: Pick<Request, "id" | "copyId">,
		version: Version,
		file: Uint8Array,
	) =>
		ctx.storage.put(copyKey(row, version), file, {
			contentType: "application/pdf",
		});

	/** Makes the copies the first signature is added to. Kept, because no two of them have the same bytes. */
	const begin = async (db: PluginDb, row: Request): Promise<Request> => {
		const started = { ...row, copyId: crypto.randomUUID() };
		for (const version of versionsOf(row)) {
			const inPublic = { version: "public", hash: row.publicHash } as const;
			const file = await startCopy({
				published: (await requests.stored(row.protocolId, version))!,
				// The public copy does not tell that there is a complete version.
				hashes:
					version === "public"
						? [inPublic]
						: [{ version, hash: row.internalHash! }, inPublic],
				typeName: row.typeName,
				date: row.date,
				roles: row.roles,
				rootUrl: new URL(ROOT_PATH, ctx.config.baseUrl).href,
			});
			await write(started, version, file);
		}
		await db
			.update(request)
			.set({ copyId: started.copyId })
			.where(eq(request.id, row.id));
		return started;
	};

	const signerOf = async (
		{ chain }: Authority,
		{ protocolId, typeId, roles }: Request,
		{ roleId, name, at, certificate }: Attempt,
	): Promise<Signer> => ({
		role: roles.find(({ id }) => id === roleId)!,
		name,
		at: Temporal.Instant.from(at),
		timeZone: await ctx.time.getTimezone({ protocolId, typeId }),
		certificate: fromBase64(certificate),
		chain,
	});

	const prepare = async (
		db: PluginDb,
		{
			publicKey,
			...input
		}: { requestId: string; roleId: string; publicKey: string },
	): Promise<{
		problem?: Problem;
		attempt?: { id: string; toSign: string[] };
	}> => {
		const allowed = await signing.check(db, {
			...input,
			level: "advanced",
			lock: true,
		});
		if (allowed.problem !== undefined) return { problem: allowed.problem };
		const found = usable();
		if (found === undefined) return { problem: "setup" };
		const key = readPublicKey(fromBase64(publicKey));
		if (key === undefined) throw new ActionAbort(m.sign_failed);

		const row =
			allowed.row.copyId === null ? await begin(db, allowed.row) : allowed.row;
		const { personId, name } = allowed;
		const at = now().round("second");
		const certificate = await certify(found.authority, {
			publicKey: key,
			name,
			at,
		});
		const made = {
			id: crypto.randomUUID(),
			...input,
			personId,
			name,
			certificate: toBase64(certificate),
			at: instantText(at),
		};
		await db
			.insert(attempt)
			.values(made)
			.onConflictDoUpdate({
				target: [attempt.requestId, attempt.personId],
				set: made,
			});
		const signer = await signerOf(found.authority, row, made);
		const toSign: string[] = [];
		for (const version of versionsOf(row)) {
			toSign.push(toBase64(await dataToSign(await read(row, version), signer)));
		}
		return { attempt: { id: made.id, toSign } };
	};

	const complete = async (
		db: PluginDb,
		{ attemptId, signatures }: { attemptId: string; signatures: string[] },
	): Promise<{ problem?: Problem }> => {
		const own = and(
			eq(attempt.id, attemptId),
			eq(attempt.personId, (await signing.ownPerson()) ?? ""),
		);
		const [made] = await db.select().from(attempt).where(own);
		const started = made && Temporal.Instant.from(made.at);
		if (
			started === undefined ||
			Temporal.Instant.compare(started.add(ATTEMPT_FOR), now()) <= 0
		) {
			return { problem: "moved" };
		}
		const { requestId, roleId, name, at } = made;
		const input = { requestId, roleId, level: "advanced" } as const;
		// Not locked: nobody waits while the timestamp service is asked. What may have changed by then is checked again.
		const before = await signing.check(db, { ...input, lock: false });
		if (before.problem !== undefined) return { problem: before.problem };
		const found = usable();
		if (found === undefined) return { problem: "setup" };
		const { row } = before;
		const signer = await signerOf(found.authority, row, made);
		// The operator changed the authority since.
		if (!hasIssued(found.authority, signer.certificate)) {
			return { problem: "moved" };
		}

		const files = new Map<Version, Uint8Array>();
		try {
			for (const [index, version] of versionsOf(row).entries()) {
				const copy = await read(row, version);
				const given = readSignature(
					signer.certificate,
					await dataToSign(copy, signer),
					fromBase64(signatures[index] ?? ""),
				);
				// Somebody signed in between, so this is about another file than now.
				if (given === undefined) return { problem: "moved" };
				const { timestampAuthority } = found;
				const signed = await addSignature(
					copy,
					signer,
					given,
					timestampAuthority,
				);
				files.set(
					version,
					before.isLast
						? await finishCopy(signed, {
								timestampAuthority,
								revocationProvider: createRevocation(
									ctx.http,
									(address, error) =>
										ctx.logger.warn(
											{ err: error, address },
											"A revocation list could not be fetched for a signed PDF",
										),
								),
							})
						: signed,
				);
			}
		} catch (error) {
			if (!(error instanceof TimestampServiceError)) throw error;
			ctx.logger.error(
				{ err: error, protocolId: row.protocolId },
				"The timestamp service failed, so a protocol was not signed",
			);
			return { problem: "service" };
		}
		const next = { id: row.id, copyId: attemptId };
		for (const [version, file] of files) await write(next, version, file);

		const allowed = await signing.check(db, { ...input, lock: true });
		if (allowed.problem !== undefined) return { problem: allowed.problem };
		// Every change of a request deletes its attempts.
		const [still] = await db.select().from(attempt).where(own);
		if (still === undefined) return { problem: "moved" };
		await requests.dropAttempts(db, row);
		await db
			.update(request)
			.set({ copyId: attemptId })
			.where(eq(request.id, row.id));
		await signing.record(db, allowed, {
			name,
			at,
			certificateHash: sha256(signer.certificate),
		});
		return {};
	};

	return { complete, prepare, root: () => authority?.root, state };
}
export type Certificates = ReturnType<typeof createCertificates>;
