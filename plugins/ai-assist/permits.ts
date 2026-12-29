/*
 * What a meeting type allows, and through which service. It is asked before every request to a service, so nothing goes
 * out after somebody has switched it off.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { createHash } from "node:crypto";
import * as v from "valibot";
import { globalSettings, typeSettings } from "./manifest.ts";
import { service, type StoredService } from "./schema.ts";

export type Permits = {
	/** What people read before they use anything. Without a text nothing is allowed. */
	notice: { text: string; hash: string };
	writer: StoredService | undefined;
	/** Whether the writer also gets internal parts and transcripts. */
	writesInternal: boolean;
	/** A recording can hold anything that was said, so only a service for internal text gets one. */
	listener: StoredService | undefined;
	instructions: string;
};

type Stored = { get: () => Promise<unknown> };
type Context = {
	settings: { global: Stored; type: (typeId: string) => Stored };
};

export async function noticeOf(ctx: Context): Promise<Permits["notice"]> {
	const { notice } = v.parse(globalSettings, await ctx.settings.global.get());
	const text = notice.trim();
	return { text, hash: createHash("sha256").update(text).digest("hex") };
}

export const writes = ({ textModel }: StoredService): boolean =>
	textModel !== "";
export const hears = ({
	speechModel,
	allowsInternal,
}: StoredService): boolean => speechModel !== "" && allowsInternal;

export async function permitsOf(
	ctx: Context,
	db: PluginDb,
	typeId: string,
): Promise<Permits> {
	const notice = await noticeOf(ctx);
	const settings = v.parse(typeSettings, await ctx.settings.type(typeId).get());
	const all = notice.text === "" ? [] : await db.select().from(service);
	const writer = all.find(
		(entry) => entry.id === settings.textService && writes(entry),
	);
	return {
		notice,
		writer,
		writesInternal:
			writer !== undefined && writer.allowsInternal && settings.textInternal,
		listener: all.find(
			(entry) => entry.id === settings.speechService && hears(entry),
		),
		instructions: settings.instructions,
	};
}
