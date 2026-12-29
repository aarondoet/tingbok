/*
 * Who may sign, and the signature itself. A signature is final: nothing here changes or removes one. It is about the
 * exact files of the request, so the files are read and compared again at that moment.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import type { EventHandle } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, isNull } from "drizzle-orm";
import type { SIGN_PROBLEMS } from "./actions.ts";
import { isCurrent, type Requests, sha256 } from "./requests.ts";
import { type Request, request, type Signature, signature } from "./schema.ts";
import { instantText } from "./times.ts";
import type { Role } from "./types.ts";

type Problem = (typeof SIGN_PROBLEMS)[number];

export function createSigning(
	ctx: ServerContext,
	{
		requests,
		now,
		completed,
	}: {
		requests: Requests;
		now: () => Temporal.Instant;
		completed: EventHandle<{ protocolId: string; typeId: string }>;
	},
) {
	const people = () => ctx.plugins.get("builtin:people")!;

	/** The person of whoever is signed in. An API key signs for nobody. */
	const ownPerson = async (): Promise<string | undefined> => {
		const { kind: who, id } = ctx.actor();
		if (who !== "user") return undefined;
		return (await ctx.asSystem(() => people().personOfUser(id!)))?.personId;
	};

	/** Answers whether somebody is in a people group, and asks for each group once. */
	const membership = (personId: string) => {
		const known = new Map<string, Promise<boolean>>();
		return (groupId: string): Promise<boolean> => {
			const found =
				known.get(groupId) ??
				ctx.asSystem(async () =>
					(await people().membersOf(groupId)).some(
						(member) => member.personId === personId,
					),
				);
			known.set(groupId, found);
			return found;
		};
	};

	const mayReadAll = (protocolId: string) =>
		ctx.permissions.allows({
			permission: "core:protocol.read-internal",
			resource: { protocolId },
		});

	/** The roles of a request that have no signature yet. */
	const openRoles = (row: Request, signed: readonly Signature[]): Role[] =>
		row.roles.filter(({ id }) => !signed.some(({ roleId }) => roleId === id));

	/** The open roles somebody can sign for. Whoever signed a protocol cannot sign it again. */
	const rolesFor = async (
		row: Request,
		signed: readonly Signature[],
		personId: string,
		isIn: (groupId: string) => Promise<boolean>,
	): Promise<Role[]> => {
		if (signed.some(({ currentId }) => currentId === personId)) return [];
		const own: Role[] = [];
		for (const role of openRoles(row, signed)) {
			if (await isIn(role.groupId)) own.push(role);
		}
		return own;
	};

	const sameFiles = async (row: Request): Promise<boolean> => {
		const matches = async (version: "public" | "internal", hash: string) => {
			const file = await requests.stored(row.protocolId, version);
			return file !== undefined && sha256(file) === hash;
		};
		return (
			(await matches("public", row.publicHash)) &&
			(row.internalHash === null ||
				(await matches("internal", row.internalHash)))
		);
	};

	/** Signs a protocol in a role, for whoever is signed in. */
	const sign = async (
		db: PluginDb,
		{ requestId, roleId }: { requestId: string; roleId: string },
	): Promise<Problem | undefined> => {
		// Locked: of two people who sign for a role at the same moment, the second finds it taken.
		const [row] = await db
			.select()
			.from(request)
			.where(and(eq(request.id, requestId), isNull(request.voidedAt)))
			.for("update");
		if (row === undefined) return "gone";
		const summary = await ctx.protocols.get(row.protocolId);
		if (!isCurrent(row, summary)) return "gone";
		if (!(await mayReadAll(row.protocolId))) return "internal";
		if (!(await requests.isApproved(row))) return "approval";

		const signed = await requests.signaturesOf(db, row.id);
		const role = openRoles(row, signed).find(({ id }) => id === roleId);
		if (role === undefined) return "taken";
		const personId = await ownPerson();
		if (personId === undefined || !(await membership(personId)(role.groupId))) {
			return "not-member";
		}
		if (signed.some(({ currentId }) => currentId === personId)) return "twice";
		if ((await ctx.auth.confirmedUntil()) === undefined) return "confirm";
		if (!(await sameFiles(row))) {
			ctx.logger.error(
				{ protocolId: row.protocolId, requestId },
				"The stored PDF of a published protocol is missing or was changed",
			);
			return "file";
		}

		const person = await ctx.asSystem(() => people().getPerson({ personId }));
		const at = instantText(now());
		await db.insert(signature).values({
			id: crypto.randomUUID(),
			requestId,
			roleId,
			personId,
			currentId: personId,
			name: person!.displayName,
			at,
		});
		await ctx.audit.write(db, {
			action: "protocol.signed",
			subject: row.protocolId,
			data: {
				requestId,
				role: role.name,
				level: row.level,
				publicHash: row.publicHash,
				...(row.internalHash === null
					? {}
					: { internalHash: row.internalHash }),
			},
		});
		if (openRoles(row, signed).length === 1) {
			await db
				.update(request)
				.set({ signedAt: at })
				.where(eq(request.id, row.id));
			await completed.emit(db, {
				protocolId: row.protocolId,
				typeId: row.typeId,
			});
		}
		return undefined;
	};

	return { mayReadAll, membership, openRoles, ownPerson, rolesFor, sign };
}
export type Signing = ReturnType<typeof createSigning>;
