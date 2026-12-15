/*
 * The source kinds other plugins registered (`registerSourceKind`) and each user's choice for them: on or off,
 * and the calendar the kind's events go to (otherwise the user's default calendar). The registry is code, filled
 * by each plugin's setup on every instance; only the choices are stored.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import type { I18nKey } from "@tingbok/plugin-sdk";
import type { CalendarSourceKind } from "./types.ts";
import { kindSetting } from "./schema.ts";

/** A registered kind, keyed by `<plugin>/<kind>`. */
export interface RegisteredKind extends CalendarSourceKind {
	key: string;
	pluginId: string;
}

/** The kinds of this process. */
export interface KindRegistry {
	register(pluginId: string, kind: CalendarSourceKind): void;
	get(key: string): RegisteredKind | undefined;
	list(): RegisteredKind[];
}

export function createKindRegistry(): KindRegistry {
	const kinds = new Map<string, RegisteredKind>();
	return {
		register(pluginId, kind) {
			if (!/^[a-z][a-z0-9_-]*$/.test(kind.id)) {
				throw new RangeError(
					`A source kind id is lower-case words: ${kind.id}`,
				);
			}
			const key = `${pluginId}/${kind.id}`;
			kinds.set(key, { ...kind, key, pluginId });
		},
		get: (key) => kinds.get(key),
		list: () => [...kinds.values()].sort((a, b) => a.key.localeCompare(b.key)),
	};
}

/** A user's choice for one kind, with the kind's registered default. */
export interface KindChoice {
	key: string;
	pluginId: string;
	label: I18nKey;
	defaultEnabled: boolean;
	enabled: boolean;
	calendarId?: string;
}

/** Each registered kind with the user's choice (the default while the user chose nothing). */
export async function kindChoicesOf(
	db: PluginDb,
	registry: KindRegistry,
	userId: string,
): Promise<KindChoice[]> {
	const kinds = registry.list();
	const rows = await db
		.select()
		.from(kindSetting)
		.where(
			and(
				eq(kindSetting.userId, userId),
				inArray(
					kindSetting.kindKey,
					kinds.map((kind) => kind.key),
				),
			),
		);
	return kinds.map((kind) => {
		const row = rows.find((item) => item.kindKey === kind.key);
		return {
			key: kind.key,
			pluginId: kind.pluginId,
			label: kind.label,
			defaultEnabled: kind.defaultEnabled,
			enabled: row ? row.enabled : kind.defaultEnabled,
			...(row?.calendarId ? { calendarId: row.calendarId } : {}),
		};
	});
}

/** Saves a user's choice for one kind (the caller checked the kind and the calendar). */
export async function saveKindChoice(
	db: PluginDb,
	userId: string,
	kindKey: string,
	choice: { enabled: boolean; calendarId?: string },
	stamp: string,
): Promise<void> {
	await db
		.insert(kindSetting)
		.values({
			userId,
			kindKey,
			enabled: choice.enabled,
			calendarId: choice.calendarId ?? null,
			updatedAt: stamp,
		})
		.onConflictDoUpdate({
			target: [kindSetting.userId, kindSetting.kindKey],
			set: {
				enabled: choice.enabled,
				calendarId: choice.calendarId ?? null,
				updatedAt: stamp,
			},
		});
}
