/*
 * The settings walker (ADR 0037): reads a plugin's Valibot settings objects into a field
 * tree for the form, and applies the value rules that depend on it (secrets, partial patches,
 * masking). Only the kinds the specification's built-in plugins need are accepted; any other kind
 * is an error when the manifest is validated, so a form never silently drops a field.
 */
import * as v from "valibot";
import { REDACTED } from "./redaction.ts";

export type SettingsIssue = { path: string; message: string };

export class SettingsSchemaError extends Error {
	constructor(readonly issues: SettingsIssue[]) {
		super(
			issues
				.map((issue) => `${issue.path || "(root)"}: ${issue.message}`)
				.join("; "),
		);
		this.name = "SettingsSchemaError";
	}
}

type Common = {
	key: string;
	/** Dot-separated keys from the scope's root, e.g. `smtp.password`. */
	path: string;
	optional: boolean;
	/** A write-only value: stored encrypted, never sent to the browser. */
	secret: boolean;
	/** i18n key of the label and of the help text. */
	title?: string;
	description?: string;
	widget?: string;
	/**
	 * The value may be left unset, meaning "as the default applies" (`v.metadata({ inherit: true })` on an
	 * optional boolean or list). A text, number or choice is unset when blank anyway.
	 */
	inherit?: boolean;
};

export type TextField = Common & {
	kind: "text";
	format: "text" | "email" | "url";
	minLength?: number;
	maxLength?: number;
};
export type NumberField = Common & {
	kind: "number";
	integer: boolean;
	min?: number;
	max?: number;
	/** `null` is a value of its own, "off", besides unset (a `nullable` number). */
	nullable?: boolean;
};

/** What a patch holds to store `null` in a nullable number; a `null` in a patch clears the field. */
export const OFF = "off";

export type BooleanField = Common & { kind: "boolean" };
export type ChoiceField = Common & { kind: "choice"; options: string[] };
export type GroupField = Common & { kind: "group"; fields: Field[] };
/** An array of primitive values, edited as a list. */
export type ListField = Common & { kind: "list"; item: "text" | "number" };
/** An array of objects, edited as repeatable rows. */
export type RowsField = Common & { kind: "rows"; fields: Field[] };
/**
 * One value per language (`perLanguage`), stored as a record from the language tag to the value. `item` describes the
 * value of any language; its key is empty, because the language is the key.
 */
export type LanguagesField = Common & {
	kind: "languages";
	item: TextField | GroupField;
};
/**
 * A setting the plugin edits in a panel of its own (`v.metadata({ custom: true })`): any schema, which the
 * generated form leaves out and the admin's generic save refuses. The plugin writes it with `ctx.settings`.
 */
export type CustomField = Common & { kind: "custom" };

export type Field =
	| TextField
	| NumberField
	| BooleanField
	| ChoiceField
	| GroupField
	| ListField
	| RowsField
	| LanguagesField
	| CustomField;

/** A plain object of settings values. */
export type Values = Record<string, unknown>;

const WRAPPERS = new Set(["optional", "nullable", "nullish"]);
/**
 * `people-group` stores a group id and `calendar-shared` a calendar id; the form shows the control the plugin
 * that owns the name provides for it (`builtin:people`, `builtin:calendar`).
 */
const TEXT_WIDGETS = new Set([
	"text",
	"textarea",
	"password",
	"people-group",
	"calendar-shared",
	"time",
]);
/** A control another name owns: `<pluginId>/<name>`, which that plugin provides (`ui.settingWidget`). */
const PLUGIN_WIDGET = /^[a-z0-9-]+:[a-z0-9-]+\/[a-z0-9-]+$/;
const BOOLEAN_WIDGETS = new Set(["switch", "checkbox"]);
const CHOICE_WIDGETS = new Set(["select", "radio"]);
const TEXT_ACTIONS = new Set([
	"email",
	"url",
	"min_length",
	"max_length",
	// Checked by the server on save; the message of a failed one is the form's "invalid value".
	"regex",
]);
const NUMBER_ACTIONS = new Set(["integer", "min_value", "max_value"]);

type Walk = { issues: SettingsIssue[] };

/** The fields of a scope's object schema. Throws `SettingsSchemaError` for an unsupported schema. */
export function settingsFields(
	schema: v.GenericSchema & { entries?: v.ObjectEntries },
): Field[] {
	const walk: Walk = { issues: [] };
	const fields = entriesOf(schema, "", walk, false);
	if (walk.issues.length > 0) throw new SettingsSchemaError(walk.issues);
	return fields;
}

function entriesOf(
	schema: unknown,
	prefix: string,
	walk: Walk,
	inCollection: boolean,
): Field[] {
	const entries = (schema as { entries?: v.ObjectEntries }).entries;
	if (!entries) {
		walk.issues.push({
			path: prefix,
			message: "a settings scope must be an object",
		});
		return [];
	}
	return Object.entries(entries).map(([key, entry]) =>
		fieldOf(entry as v.GenericSchema, key, prefix, walk, inCollection),
	);
}

function fieldOf(
	schema: v.GenericSchema,
	key: string,
	prefix: string,
	walk: Walk,
	inCollection: boolean,
): Field {
	const path = prefix && key ? `${prefix}.${key}` : prefix || key;
	const issue = (message: string) => walk.issues.push({ path, message });
	let optional = false;
	let nullable = false;
	let inner = schema as unknown as Record<string, unknown> & {
		type: string;
		wrapped?: v.GenericSchema;
		pipe?: unknown[];
	};
	while (WRAPPERS.has(inner.type) && inner.wrapped) {
		optional = true;
		nullable ||= inner.type !== "optional";
		inner = inner.wrapped as unknown as typeof inner;
	}
	const meta = {
		...(v.getMetadata(inner as unknown as v.GenericSchema) as Record<
			string,
			unknown
		>),
		...(v.getMetadata(schema) as Record<string, unknown>),
	};
	if (meta.custom !== undefined && typeof meta.custom !== "boolean") {
		issue("the custom flag must be true or false");
	}
	if (meta.custom === true) {
		if (prefix !== "")
			issue("only a setting of the scope itself can be custom");
		if (meta.secret !== undefined) issue("a custom setting cannot be a secret");
		return { key, path, optional, secret: false, kind: "custom" };
	}
	const title =
		v.getTitle(schema) ?? v.getTitle(inner as unknown as v.GenericSchema);
	const description =
		v.getDescription(schema) ??
		v.getDescription(inner as unknown as v.GenericSchema);
	const actions = validationActions(inner, path, walk);

	const secret = meta.secret === true;
	if (meta.secret !== undefined && typeof meta.secret !== "boolean") {
		issue("the secret flag must be true or false");
	}
	if (secret && inner.type !== "string") {
		issue("a secret must be a text value");
	}
	if (secret && inCollection) {
		issue("secret settings inside a list of objects are not supported");
	}
	const widget = typeof meta.widget === "string" ? meta.widget : undefined;
	if (meta.widget !== undefined && widget === undefined) {
		issue("the widget must be a name");
	}
	const inherit = meta.inherit === true;
	if (meta.inherit !== undefined && typeof meta.inherit !== "boolean") {
		issue("the inherit flag must be true or false");
	}
	if (inherit && !(optional && ["boolean", "array"].includes(inner.type))) {
		issue("only an optional boolean or list can be left to inherit");
	}
	const common: Common = {
		key,
		path,
		optional,
		secret,
		...(inherit ? { inherit } : {}),
		...(title !== undefined ? { title } : {}),
		...(description !== undefined ? { description } : {}),
		...(widget !== undefined ? { widget } : {}),
	};
	const checkWidget = (allowed: Set<string>) => {
		if (widget !== undefined && !allowed.has(widget)) {
			issue(`the widget "${widget}" does not fit this kind`);
		}
	};
	const rejectActions = (allowed: Set<string>) => {
		for (const action of actions) {
			if (!allowed.has(action.type)) {
				issue(`the check "${action.type}" is not supported here`);
			}
		}
	};

	switch (inner.type) {
		case "string": {
			rejectActions(TEXT_ACTIONS);
			if (!PLUGIN_WIDGET.test(widget ?? "")) checkWidget(TEXT_WIDGETS);
			if (secret && widget !== undefined && widget !== "password") {
				issue("a secret text is shown as a password");
			}
			const format = actions.some((a) => a.type === "email")
				? "email"
				: actions.some((a) => a.type === "url")
					? "url"
					: "text";
			const minLength = requirementOf(actions, "min_length");
			const maxLength = requirementOf(actions, "max_length");
			return {
				...common,
				kind: "text",
				format,
				...(minLength !== undefined ? { minLength } : {}),
				...(maxLength !== undefined ? { maxLength } : {}),
			};
		}
		case "number": {
			rejectActions(NUMBER_ACTIONS);
			checkWidget(new Set());
			const min = requirementOf(actions, "min_value");
			const max = requirementOf(actions, "max_value");
			return {
				...common,
				kind: "number",
				integer: actions.some((a) => a.type === "integer"),
				...(nullable ? { nullable } : {}),
				...(min !== undefined ? { min } : {}),
				...(max !== undefined ? { max } : {}),
			};
		}
		case "boolean":
			rejectActions(new Set());
			checkWidget(BOOLEAN_WIDGETS);
			return { ...common, kind: "boolean" };
		case "picklist": {
			rejectActions(new Set());
			checkWidget(CHOICE_WIDGETS);
			const options = (inner as unknown as { options: unknown }).options;
			const strings =
				Array.isArray(options) && options.every((o) => typeof o === "string");
			if (!strings) issue("a picklist must list strings");
			return {
				...common,
				kind: "choice",
				options: strings ? (options as string[]) : [],
			};
		}
		case "object": {
			rejectActions(new Set());
			checkWidget(new Set());
			return {
				...common,
				kind: "group",
				fields: entriesOf(inner, path, walk, inCollection),
			};
		}
		case "array": {
			rejectActions(new Set());
			checkWidget(new Set());
			const item = (inner as unknown as { item: v.GenericSchema }).item;
			const itemType = (item as unknown as { type: string }).type;
			if (itemType === "string" || itemType === "number") {
				return {
					...common,
					kind: "list",
					item: itemType === "string" ? "text" : "number",
				};
			}
			if (itemType === "object") {
				return {
					...common,
					kind: "rows",
					fields: entriesOf(item, path, walk, true),
				};
			}
			issue(`a list of "${itemType}" values is not supported`);
			return { ...common, kind: "list", item: "text" };
		}
		case "record": {
			if (meta.perLanguage !== true) {
				issue("a record is supported only as perLanguage(…)");
			}
			rejectActions(new Set());
			checkWidget(new Set());
			// Inside a collection no field can be a secret, and a value per language is stored the same way.
			const item = fieldOf(
				(inner as unknown as { value: v.GenericSchema }).value,
				"",
				path,
				walk,
				true,
			);
			if (item.kind === "text" || item.kind === "group") {
				return { ...common, kind: "languages", item };
			}
			issue(`a "${item.kind}" value per language is not supported`);
			return { ...common, kind: "text", format: "text" };
		}
		default:
			issue(`the kind "${inner.type}" is not supported in settings`);
			return { ...common, kind: "text", format: "text" };
	}
}

type Action = { type: string; requirement?: unknown };

/** The validation and transformation actions of a schema's pipe (the first item is the schema). */
function validationActions(
	inner: { pipe?: unknown[] },
	path: string,
	walk: Walk,
): Action[] {
	const actions: Action[] = [];
	for (const item of inner.pipe ?? []) {
		const action = item as {
			kind: string;
			type: string;
			requirement?: unknown;
		};
		if (action.kind === "schema" || action.kind === "metadata") continue;
		if (action.kind === "validation") {
			actions.push({ type: action.type, requirement: action.requirement });
			continue;
		}
		if (action.kind === "transformation" && action.type === "trim") continue;
		walk.issues.push({
			path,
			message: `the ${action.kind} "${action.type}" is not supported in settings`,
		});
	}
	return actions;
}

function requirementOf(actions: Action[], type: string): number | undefined {
	const action = actions.find((a) => a.type === type);
	return typeof action?.requirement === "number"
		? action.requirement
		: undefined;
}

/* ---- values ------------------------------------------------------------------------------- */

function isPlainObject(value: unknown): value is Values {
	return (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		(Object.getPrototypeOf(value) === Object.prototype ||
			Object.getPrototypeOf(value) === null)
	);
}

/** Replaces each secret text leaf (in groups, at any depth) with `transform(path, value)`. */
export function mapSecrets(
	fields: readonly Field[],
	values: Values,
	transform: (path: string, value: string) => unknown,
): Values {
	const out: Values = { ...values };
	for (const field of fields) {
		const current = out[field.key];
		if (field.kind === "group" && isPlainObject(current)) {
			out[field.key] = mapSecrets(field.fields, current, transform);
		} else if (field.secret && typeof current === "string") {
			out[field.key] = transform(field.path, current);
		}
	}
	return out;
}

/** The values without their secret fields, which never leave the server. */
export function withoutSecrets(
	fields: readonly Field[],
	values: Values,
): Values {
	const out: Values = {};
	for (const [key, value] of Object.entries(values)) {
		const field = fields.find((f) => f.key === key);
		if (!field || field.secret) continue;
		out[key] =
			field.kind === "group" && isPlainObject(value)
				? withoutSecrets(field.fields, value)
				: value;
	}
	return out;
}

/** The paths of the secret fields that hold a value. */
export function secretsSet(fields: readonly Field[], values: Values): string[] {
	const paths: string[] = [];
	mapSecrets(fields, values, (path) => {
		paths.push(path);
		return undefined;
	});
	return paths;
}

/** A copy for the audit log: secret fields replaced by the redaction marker. */
export function maskSecrets(fields: readonly Field[], values: Values): Values {
	return mapSecrets(fields, values, () => REDACTED);
}

/**
 * The stored values after a write, as the new state: `patch` applied to `base` (the current
 * plaintext). `undefined` leaves a field as it is; `null` clears it; `OFF` stores `null` in a
 * nullable number; a blank secret keeps the stored secret. Nested groups are patched field by field. Lists, rows and
 * values per language are replaced whole.
 */
export function applyPatch(
	fields: readonly Field[],
	base: Values,
	patch: Values,
): Values {
	const out: Values = { ...base };
	for (const field of fields) {
		const next = patch[field.key];
		if (next === undefined) continue;
		if (next === null) {
			delete out[field.key];
			continue;
		}
		if (field.secret && next === "") continue;
		if (field.kind === "number" && field.nullable && next === OFF) {
			out[field.key] = null;
			continue;
		}
		if (field.kind === "group" && isPlainObject(next)) {
			const current = base[field.key];
			out[field.key] = applyPatch(
				field.fields,
				isPlainObject(current) ? current : {},
				next,
			);
			continue;
		}
		out[field.key] = next;
	}
	return out;
}

/** The top-level keys whose values differ between two states. */
export function changedKeys(before: Values, after: Values): string[] {
	const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
	return [...keys].filter(
		(key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
	);
}
