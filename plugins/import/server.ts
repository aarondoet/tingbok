import {
	defineServer,
	type DraftBlock,
	type DraftId,
	type PluginDb,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, inArray, ne } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import * as v from "valibot";
import {
	ATTACHMENT_MAX,
	declared,
	sourceKey,
	type TargetState,
} from "./actions.ts";
import { readDate } from "./dates.ts";
import manifest from "./manifest.ts";
import { meetingLine } from "./meeting.ts";
import { itemNumbers, rewrite } from "./rewrite.ts";
import { importedProtocol, newNumber } from "./schema.ts";
import type {} from "./types.ts";

const PERMISSION = "tingbok:import.use";
/** All plugins share the origin keys of protocols. */
const originKey = (key: string) => `tingbok:import/${key}`;
/** The most numbers `issueIds` gives at once. */
const ISSUED_AT_ONCE = 1000;

const upload = v.object({
	key: sourceKey,
	name: v.string(),
	access: v.picklist(["public", "internal"]),
	file: v.file(),
});

type Row = typeof importedProtocol.$inferSelect;

/** The protocol of a key while its import goes on; the row is held until the transaction ends. */
async function unfinished(tx: PluginDb, key: string): Promise<Row> {
	const [row] = await tx
		.select()
		.from(importedProtocol)
		.where(
			and(eq(importedProtocol.key, key), ne(importedProtocol.state, "done")),
		)
		.for("update");
	if (row === undefined) throw new Error(`No import of ${key} is going on`);
	return row;
}

/** The numbers of a batch, by those in the files. */
async function numbersOf(tx: PluginDb, batchId: string) {
	const rows = await tx
		.select()
		.from(newNumber)
		.where(eq(newNumber.batchId, batchId));
	return new Map(rows.map(({ source, number }) => [source, number]));
}

/** The IDs in a text, read with the draft of a protocol, which stays as it is. */
async function idsIn(
	ctx: ServerContext,
	protocolId: string,
	text: string,
): Promise<readonly DraftId[]> {
	let ids: readonly DraftId[] = [];
	await ctx.protocols.edit({
		protocolId,
		change: (draft) => {
			const before = draft.text;
			draft.setText(text);
			ids = draft.ids;
			draft.setText(before);
		},
	});
	return ids;
}

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const imported = ctx.events.define(
			"protocol.imported",
			v.object({ protocolId: v.string() }),
		);
		const people = () => ctx.plugins.get("builtin:people")!;

		ctx.availability.define("use", () =>
			ctx.permissions.allows({ permission: PERMISSION }),
		);

		ctx.actions.define("compare", {
			...declared.compare,
			permission: PERMISSION,
			handler: async ({ keys, handles }, { db }) => {
				const types: { id: string; name: string; shortName: string }[] = [];
				for (const { id, name, shortName } of await ctx.types.readable()) {
					const mayCreate = await ctx.permissions.allows({
						permission: "core:protocol.create",
						resource: { typeId: id },
					});
					if (mayCreate) types.push({ id, name, shortName });
				}
				const rows = new Map(
					(
						await db
							.select()
							.from(importedProtocol)
							.where(inArray(importedProtocol.key, keys))
					).map((row) => [row.key, row]),
				);
				const known: {
					key: string;
					path: string;
					as: "imported" | "unfinished" | "original";
				}[] = [];
				for (const key of keys) {
					const row = rows.get(key);
					const [, original] = /^protocol:(.*)$/.exec(key) ?? [];
					const protocolId = row?.protocolId ?? original;
					const found =
						protocolId === undefined
							? undefined
							: await ctx.protocols.get(protocolId);
					if (found === undefined) continue;
					known.push({
						key,
						path: `/protocols/${found.slug}`,
						as:
							row === undefined
								? "original"
								: row.state === "done"
									? "imported"
									: "unfinished",
					});
				}
				const found: { personId: string; handle?: string; name: string }[] = [];
				for (const handle of new Set(handles)) {
					const person = await people().resolveHandle(handle);
					if (person?.type !== "person" || person.archived) continue;
					found.push({
						personId: person.personId,
						handle,
						name: person.displayName,
					});
				}
				return { types, known, people: found };
			},
		});

		ctx.actions.define("begin", {
			...declared.begin,
			permission: PERMISSION,
			handler: async ({ keys, people: given }, { db }) => {
				// What an earlier import of the same files began is continued, so that its numbers stay.
				const [earlier] = await db
					.select({ batchId: importedProtocol.batchId })
					.from(importedProtocol)
					.where(inArray(importedProtocol.key, keys))
					.limit(1);
				const batchId = earlier?.batchId ?? randomUUID();
				const settled = await numbersOf(db, batchId);
				for (const { source, is } of given) {
					if (settled.has(source)) continue;
					const { personId } =
						"guest" in is
							? await people().createGuest({ displayName: is.guest })
							: is;
					await db
						.insert(newNumber)
						.values({ batchId, source, number: personId })
						.onConflictDoNothing();
				}
				return { batchId };
			},
		});

		/** Gives every item of a text that has no number in the batch yet a new one. */
		const issueNumbers = async (
			tx: PluginDb,
			{ batchId, protocolId }: Row,
			text: string,
		) => {
			const settled = await numbersOf(tx, batchId);
			const items = itemNumbers(await idsIn(ctx, protocolId, text));
			for (const [namespace, all] of items) {
				const sources = all.filter((source) => !settled.has(source));
				for (let at = 0; at < sources.length; at += ISSUED_AT_ONCE) {
					const some = sources.slice(at, at + ISSUED_AT_ONCE);
					const numbers = await ctx.protocols.issueIds({
						protocolId,
						namespace,
						count: some.length,
					});
					// None when the plugin that numbers them does not run: they lose their number when they are written.
					if (numbers.length === 0) break;
					await tx
						.insert(newNumber)
						.values(
							some.map((source, index) => ({
								batchId,
								source,
								number: numbers[index]!,
							})),
						)
						.onConflictDoNothing();
				}
			}
		};

		ctx.actions.define("create", {
			...declared.create,
			permission: PERMISSION,
			handler: async ({ batchId, key, typeId, date, text }, { db }) => {
				const { protocolId, created } = await ctx.protocols.create({
					typeId,
					originKey: originKey(key),
					// The schema lets nothing else through.
					date: readDate(date)!,
					markdown: "",
				});
				const row = { key, batchId, protocolId, state: "created" as const };
				const insert = db.insert(importedProtocol).values(row);
				// A protocol that was deleted since is made again.
				await (created
					? insert.onConflictDoUpdate({
							target: importedProtocol.key,
							set: row,
						})
					: insert.onConflictDoNothing());
				await issueNumbers(db, await unfinished(db, key), text);
				const { slug } = (await ctx.protocols.get(protocolId))!;
				return { path: `/protocols/${slug}` };
			},
		});

		ctx.actions.define("write", {
			...declared.write,
			permission: PERMISSION,
			handler: async ({ key, text }, { db, actor }) => {
				const { batchId, protocolId, state } = await unfinished(db, key);
				if (state !== "created") return { leftOut: [] };
				const numbers = await numbersOf(db, batchId);
				// Only somebody with an account gets here.
				const { locale } = (await ctx.users.get(actor.id!))!;
				const today = Temporal.Now.zonedDateTimeISO(
					await ctx.time.getTimezone({ protocolId }),
				).toPlainDate();
				let leftOut: string[] = [];
				await ctx.protocols.edit({
					protocolId,
					change: (draft) => {
						leftOut = rewrite(draft, {
							text,
							numbers,
							meetingText: (block: DraftBlock) =>
								meetingLine(block, { today, locale }),
						});
					},
				});
				await db
					.update(importedProtocol)
					.set({ state: "written" })
					.where(eq(importedProtocol.key, key));
				return { leftOut };
			},
		});

		ctx.routes.add({
			method: "POST",
			path: "/attachments",
			permission: PERMISSION,
			body: "form",
			maxBytes: ATTACHMENT_MAX,
			output: v.object({ added: v.boolean() }),
			handler: async (form, { db }) => {
				const { key, name, access, file } = v.parse(
					upload,
					Object.fromEntries(form),
				);
				const { protocolId } = await unfinished(db, key);
				const there = await ctx.attachments.list(protocolId);
				// An import that goes on finds what it sent before.
				const same = (other: string) =>
					other.toLowerCase() === name.toLowerCase();
				if (there.some((attachment) => same(attachment.name))) {
					return { added: false };
				}
				await ctx.attachments.add({
					protocolId,
					name,
					access,
					mime: file.type,
					body: file.stream(),
				});
				return { added: true };
			},
		});

		/** Moves a protocol forward to its state, from wherever an import that stopped left it. */
		const moveTo = async (protocolId: string, to: TargetState) => {
			const summary = await ctx.protocols.get(protocolId);
			if (to === "planned") return;
			if (summary?.status === "planned") {
				await ctx.protocols.changeStatus({ protocolId, to: "in-progress" });
			}
			if (to === "draft" && summary?.status !== "draft") {
				await ctx.protocols.changeStatus({ protocolId, to });
			}
		};

		ctx.actions.define("finish", {
			...declared.finish,
			permission: PERMISSION,
			handler: async ({ key, to }, { db }) => {
				const { protocolId } = await unfinished(db, key);
				await moveTo(protocolId, to);
				await db
					.update(importedProtocol)
					.set({ state: "done" })
					.where(eq(importedProtocol.key, key));
				await imported.emit(db, { protocolId });
				return {};
			},
		});

		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await ctx.db
				.delete(importedProtocol)
				.where(eq(importedProtocol.protocolId, protocolId));
		});
	},
});
