/*
 * Extra fields of people that other plugins add (`registerField`), such as a phone number. The plugin stores the
 * values in its own tables; the people registry shows, checks, edits and exports them. The registry of fields is
 * code, filled by each plugin's setup on every instance.
 *
 * A plugin's tables are out of reach of this plugin's transactions, so a value is written last, after everything
 * that could still refuse the change.
 */
import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { FieldDenial, PersonField } from "./types.ts";

/** A field with its key, `<plugin>/<id>`: its name in patches, audit entries and CSV files. */
export type RegisteredField = PersonField & { key: string; pluginId: PluginId };

/** A value as it is stored, or why it cannot be. */
export type FieldValue =
	{ value: string | null } | { problem: "invalid" | "too-long" };

/** The most characters of a value. */
const LIMITS = { text: 200, multiline: 2000, date: 10, choice: 200 } as const;
/** How many people a plugin is asked about at once. */
const PAGE_SIZE = 500;

function isDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	try {
		Temporal.PlainDate.from(value);
		return true;
	} catch {
		return false;
	}
}

/** The typed text as the field stores it: without spaces around it, and nothing for an empty one. */
export function fieldValue(field: PersonField, typed: string): FieldValue {
	const value = typed.replace(/\r\n?/g, "\n").trim();
	if (value === "") return { value: null };
	if (value.length > LIMITS[field.type]) return { problem: "too-long" };
	const valid = {
		text: () => !value.includes("\n"),
		multiline: () => true,
		date: () => isDate(value),
		choice: () => field.options!.some((option) => option.value === value),
	}[field.type]();
	return valid ? { value } : { problem: "invalid" };
}

export type FieldValues = ReadonlyMap<string, Readonly<Record<string, string>>>;

export function createFields(ctx: Pick<ServerContext, "plugins" | "logger">) {
	const registered = new Map<string, RegisteredField>();

	function register(pluginId: PluginId, field: PersonField): void {
		if (!/^[a-z][a-z0-9_-]*$/.test(field.id)) {
			throw new RangeError(`A field id is lower-case words: ${field.id}`);
		}
		if ((field.type === "choice") !== (field.options ?? []).length > 0) {
			throw new RangeError(
				`Exactly the fields of the type "choice" have options: ${field.id}`,
			);
		}
		const key = `${pluginId}/${field.id}`;
		registered.set(key, { ...field, key, pluginId });
	}

	/** The fields of the plugins that are enabled. */
	const list = (): RegisteredField[] =>
		[...registered.values()]
			.filter(({ pluginId }) => ctx.plugins.version(pluginId) !== undefined)
			.sort((a, b) => a.key.localeCompare(b.key));

	async function read(
		field: RegisteredField,
		personIds: readonly string[],
	): Promise<Map<string, string>> {
		const values = new Map<string, string>();
		for (let from = 0; from < personIds.length; from += PAGE_SIZE) {
			const page = personIds.slice(from, from + PAGE_SIZE);
			for (const [personId, value] of await field.read(page)) {
				if (value !== "") values.set(personId, value);
			}
		}
		return values;
	}

	/** The values of these people in these fields, by person and key. */
	async function valuesOf(
		personIds: readonly string[],
		fields: readonly RegisteredField[] = list(),
	): Promise<FieldValues> {
		const all = new Map<string, Record<string, string>>();
		for (const field of fields) {
			for (const [personId, value] of await read(field, personIds)) {
				all.set(personId, { ...all.get(personId), [field.key]: value });
			}
		}
		return all;
	}

	/** The fields a page can show now: one whose plugin fails is left out, so the rest of the person stays. */
	async function shown(
		personIds: readonly string[],
		{ manages }: { manages: boolean },
	): Promise<{ field: RegisteredField; values: Map<string, string> }[]> {
		const found = [];
		for (const field of list()) {
			if (!manages && field.visible !== "readers") continue;
			try {
				found.push({ field, values: await read(field, personIds) });
			} catch (error) {
				ctx.logger.warn(
					{ err: error, field: field.key },
					"A plugin could not read its field of people; it is left out",
				);
			}
		}
		return found;
	}

	/** Why the field's plugin refuses a value; an empty value is never refused. */
	async function denialOf(
		field: RegisteredField,
		value: string | null,
		personId?: string,
	): Promise<FieldDenial | undefined> {
		if (value === null) return undefined;
		return field.check?.({
			value,
			...(personId === undefined ? {} : { personId }),
		});
	}

	/** Moves the values of a merged person to the one they were merged into, unless that one has its own. */
	async function move(fromId: string, intoId: string): Promise<void> {
		for (const field of list()) {
			const values = await read(field, [fromId, intoId]);
			const value = values.get(fromId);
			if (value === undefined) continue;
			if (!values.has(intoId)) {
				await field.write({ personId: intoId, value });
			}
			await field.write({ personId: fromId, value: null });
		}
	}

	/** Removes every value of these people. */
	async function clear(personIds: readonly string[]): Promise<void> {
		for (const field of list()) {
			for (const personId of (await read(field, personIds)).keys()) {
				await field.write({ personId, value: null });
			}
		}
	}

	return { register, list, valuesOf, shown, denialOf, move, clear };
}

export type Fields = ReturnType<typeof createFields>;
