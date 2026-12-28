/*
 * The meeting type admin's forms. The client imports these schemas (for `form.preflight`), so they
 * hold only Valibot schemas and types: no server imports. Form fields arrive as strings, arrays of
 * strings (`name[]`) or nested objects (`agendaStart[0].title`), and each schema transforms them
 * into the values the server stores.
 */
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import {
	ACCESS_LEVELS,
	FIELD_KEY_PATTERN,
	INDEXING_VALUES,
	NAME_LENGTH,
	SHORT_NAME_PATTERN,
} from "#lib/meeting-types/values.ts";
import { FIELD_KINDS, type FieldDef } from "#lib/syntax/frontmatter.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	ruleAction,
	type RulePartEntry,
	ruleTrigger,
} from "#lib/rules/catalogue.ts";
import {
	isCoreTrigger,
	OFFSET_MINUTES_MAX,
	offsetOfMinutes,
} from "#lib/rules/values.ts";
import {
	RecurrenceError,
	type RecurrenceForm,
	recurrenceFromForm,
	type StoredRecurrence,
} from "@tingbok/plugin-sdk/recurrence";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DIGITS = /^\d{1,6}$/;

/** A checkbox: `on` when ticked, nothing when not. */
const checkbox = v.pipe(
	v.optional(v.string(), ""),
	v.transform((value) => value === "on"),
);

const Id = v.pipe(v.string(), v.uuid());

/** The name of a meeting type. */
const Name = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(NAME_LENGTH.min, () => m.meeting_type_error_name_required()),
	v.maxLength(NAME_LENGTH.max, () => m.meeting_type_error_name_length()),
);

/** The short name, which also prefixes the protocols' slugs. */
const ShortName = v.pipe(
	v.string(),
	v.trim(),
	v.regex(SHORT_NAME_PATTERN, () => m.meeting_type_error_short_name()),
);

/** The form of a new meeting type (admins only). */
export const CreateMeetingType = v.object({
	name: Name,
	shortName: ShortName,
});
export type CreateMeetingType = v.InferOutput<typeof CreateMeetingType>;

/** The type a form or command acts on. */
export const MeetingTypeRef = v.object({ id: Id });
export type MeetingTypeRef = v.InferOutput<typeof MeetingTypeRef>;

/** A group name of an access list: trimmed, not empty, not longer than 200 characters. */
const GroupName = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(200, () => m.meeting_type_error_group_length()),
);

/** The four access lists of a type, as the form sends them (`access.public[]`, …). */
const AccessLists = v.object({
	public: v.optional(v.array(GroupName), []),
	internal: v.optional(v.array(GroupName), []),
	editorial: v.optional(v.array(GroupName), []),
	manage: v.optional(v.array(GroupName), []),
});
export type AccessLists = v.InferOutput<typeof AccessLists>;

/** The access lists form (admins only): the groups of each level, replaced as a whole. */
export const SaveAccessLists = v.object({
	id: Id,
	// A form sends no list for a level nobody filled in; a missing `access` is an empty set of lists.
	access: v.optional(AccessLists, () => ({})),
});
export type SaveAccessLists = v.InferInput<typeof SaveAccessLists>;

/** Every access level, for the form's fields. */
export const accessLevels = ACCESS_LEVELS;

/** One row of the agenda editor: a title and optional text. */
const AgendaRow = v.object({
	title: v.optional(v.string(), ""),
	content: v.optional(v.string(), ""),
});

/** The agenda items of a type, from its start or its end (`agendaStart[0].title`, …). */
const Agenda = v.pipe(
	v.optional(v.array(AgendaRow), []),
	v.transform((rows) =>
		rows
			.map((row) => ({ title: row.title.trim(), content: row.content.trim() }))
			.filter((row) => row.title !== "" || row.content !== ""),
	),
	v.check(
		(rows) => rows.every((row) => row.title !== ""),
		() => m.meeting_type_error_agenda_title(),
	),
	v.transform((rows) =>
		rows.map((row) =>
			row.content === ""
				? { title: row.title }
				: { title: row.title, content: row.content },
		),
	),
);

/** One option of an enum field: its stored value and its label per locale. */
const FieldOptionRow = v.object({
	value: v.optional(v.string(), ""),
	label: v.optional(v.record(v.string(), v.string()), {}),
});

/** One declared field: its key, kind, whether it is required, its labels and (for enums) options. */
const FieldRow = v.object({
	key: v.optional(v.string(), ""),
	kind: v.optional(v.string(), "text"),
	required: checkbox,
	label: v.optional(v.record(v.string(), v.string()), {}),
	options: v.optional(v.array(FieldOptionRow), []),
});

/**
 * The fields of a type. A label is keyed by locale tag; the form names its inputs with the tag's `-`
 * replaced by `_` (`label.pt_BR`), since a tag is not a valid field name, and the schema turns them back.
 */
function labelOf(label: Record<string, string>): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [tag, text] of Object.entries(label)) {
		const value = text.trim();
		if (value !== "") result[tag.replaceAll("_", "-")] = value;
	}
	return result;
}

/** Whether a field has a key that is not a valid front-matter key, an unknown kind or no label. */
function fieldProblem(field: {
	key: string;
	kind: string;
	label: Readonly<Record<string, string>>;
}): boolean {
	return (
		!FIELD_KEY_PATTERN.test(field.key) ||
		!(FIELD_KINDS as readonly string[]).includes(field.kind) ||
		Object.keys(field.label).length === 0
	);
}

const Fields = v.pipe(
	v.optional(v.array(FieldRow), []),
	v.transform((rows): FieldDef[] =>
		rows
			.filter(
				(row) =>
					row.key.trim() !== "" ||
					Object.values(row.label).some((text) => text.trim() !== ""),
			)
			.map((row) => {
				const key = row.key.trim();
				const kind = row.kind as FieldDef["kind"];
				const options = row.options
					.filter((option) => option.value.trim() !== "")
					.map((option) => ({
						value: option.value.trim(),
						label: labelOf(option.label),
					}));
				return {
					key,
					kind,
					required: row.required,
					label: labelOf(row.label),
					...(kind === "enum" ? { options } : {}),
				};
			}),
	),
	v.check(
		(fields) => fields.every((field) => !fieldProblem(field)),
		() => m.meeting_type_error_field(),
	),
	v.check(
		(fields) => {
			const keys = fields.map((field) => field.key);
			return new Set(keys).size === keys.length;
		},
		() => m.meeting_type_error_field_duplicate(),
	),
);

/** The recurrence builder's fields (`recurrence.freq`, …), converted to the stored rule. */
const RecurrenceFields = v.pipe(
	v.object({
		enabled: checkbox,
		// Meetings repeat by weeks or months; the rules also know days and years.
		freq: v.optional(v.picklist(["WEEKLY", "MONTHLY"]), "WEEKLY"),
		interval: v.optional(v.string(), "1"),
		weekdays: v.optional(v.array(v.string()), []),
		ordinal: v.optional(v.string(), "1"),
		weekday: v.optional(v.string(), "MO"),
		date: v.optional(v.string(), ""),
		time: v.optional(v.string(), ""),
		end: v.optional(v.string(), "never"),
		until: v.optional(v.string(), ""),
		count: v.optional(v.string(), ""),
	}),
	v.rawTransform(({ dataset, addIssue, NEVER }): StoredRecurrence | null => {
		const { enabled, ...fields } = dataset.value;
		if (!enabled) return null;
		try {
			return recurrenceFromForm(fields as unknown as RecurrenceForm);
		} catch (error) {
			if (!(error instanceof RecurrenceError)) throw error;
			addIssue({ message: m.meeting_type_error_recurrence() });
			return NEVER;
		}
	}),
);

/** The optional start time of a type, `HH:MM` (empty for none). */
const DefaultStart = v.pipe(
	v.optional(v.string(), ""),
	v.trim(),
	v.check(
		(value) => value === "" || TIME.test(value),
		() => m.meeting_type_error_default_start(),
	),
	v.transform((value) =>
		value === "" ? null : Temporal.PlainTime.from(value),
	),
);

/** The optional length of a type in whole minutes (empty for none). */
const DefaultDuration = v.pipe(
	v.optional(v.string(), ""),
	v.trim(),
	v.check(
		(value) => value === "" || (DIGITS.test(value) && Number(value) > 0),
		() => m.meeting_type_error_default_duration(),
	),
	v.transform((value) =>
		value === "" ? null : Temporal.Duration.from({ minutes: Number(value) }),
	),
);

/** The search-engine setting of a type or a protocol (§10.9). */
const Indexing = v.picklist(INDEXING_VALUES, () =>
	m.meeting_type_error_indexing(),
);

/** The settings form of an existing type (manage level). Every value is stored as the form sends it, converted. */
export const SaveMeetingTypeSettings = v.object({
	id: Id,
	name: Name,
	shortName: ShortName,
	anonymousRead: checkbox,
	indexing: Indexing,
	// A request without the repeat's fields does not repeat (the stored value is null).
	recurrence: v.optional(RecurrenceFields, {}),
	defaultStartTime: DefaultStart,
	defaultDuration: DefaultDuration,
	agendaStart: Agenda,
	agendaEnd: Agenda,
	fields: Fields,
	// The PDF template of the type's exports; empty selects the template that ships with the app.
	templateId: v.pipe(
		v.optional(v.string(), ""),
		v.transform((value) => (value === "" ? null : value)),
		v.nullable(Id),
	),
});
export type SaveMeetingTypeSettings = v.InferOutput<
	typeof SaveMeetingTypeSettings
>;
export type SaveMeetingTypeSettingsInput = v.InferInput<
	typeof SaveMeetingTypeSettings
>;

/** The text of the recurrence fields is kept in the builder's own form type. */
export type { RecurrenceForm };

/** One rule row of the rules form (`rules[0].kind`, …). The row marked for removal is dropped. */
const RuleFields = v.object({
	id: v.optional(v.string(), ""),
	enabled: checkbox,
	remove: checkbox,
	kind: v.string(() => m.meeting_type_error_rule_kind()),
	// The config of a plugin's trigger as JSON text, kept by the trigger's own form as the action's is.
	triggerConfig: v.optional(v.string(), "{}"),
	minutes: v.pipe(
		v.optional(v.string(), "0"),
		v.trim(),
		v.check(
			(value) => DIGITS.test(value) && Number(value) <= OFFSET_MINUTES_MAX,
			() => m.meeting_type_error_rule_offset(),
		),
	),
	action: v.string(() => m.meeting_type_error_rule_action()),
	// The action's config as JSON text: the editor keeps it in step with the action's own form.
	config: v.optional(v.string(), "{}"),
});

/** A row must name a trigger and an action that exist; one marked for removal may name those of a plugin that is gone. */
const RuleRow = v.pipe(
	RuleFields,
	v.forward(
		v.check(
			(row) => row.remove || ruleTrigger(row.kind) !== undefined,
			() => m.meeting_type_error_rule_kind(),
		),
		["kind"],
	),
	v.forward(
		v.check(
			(row) => row.remove || ruleAction(row.action) !== undefined,
			() => m.meeting_type_error_rule_action(),
		),
		["action"],
	),
);

/** The config of a rule as JSON text: an object, or `undefined` when the text is not one. */
function configOf(text: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
}

/** Whether a trigger or an action takes a config. */
const accepts = (
	entry: RulePartEntry | undefined,
	config: Record<string, unknown> | undefined,
): boolean =>
	entry !== undefined && config !== undefined && v.is(entry.config, config);

/** The rules of a type as stored (`meeting_type.rules`): an offset is an ISO duration, absent for none. */
const Rules = v.pipe(
	v.optional(v.array(RuleRow), []),
	v.transform((rows) => rows.filter((row) => !row.remove)),
	v.transform((rows) =>
		rows.map((row) => {
			const minutes = Number(row.minutes);
			return {
				// An empty id is a new rule; the server gives it one.
				id: row.id.trim(),
				trigger: {
					kind: row.kind,
					...(minutes === 0 ? {} : { offset: offsetOfMinutes(minutes) }),
					// Core's triggers have no config.
					...(isCoreTrigger(row.kind)
						? {}
						: { config: configOf(row.triggerConfig) }),
				},
				action: { id: row.action, config: configOf(row.config) },
				enabled: row.enabled,
			};
		}),
	),
	// Every rule's configs must be objects that the schemas of its trigger and its action accept.
	v.check(
		(rules) =>
			rules.every(
				({ trigger, action }) =>
					(isCoreTrigger(trigger.kind) ||
						accepts(ruleTrigger(trigger.kind), trigger.config)) &&
					accepts(ruleAction(action.id), action.config),
			),
		() => m.meeting_type_error_rule_config(),
	),
	v.transform((rules) =>
		rules.map((rule) => ({
			...rule,
			// The check above refuses any rule whose config is missing.
			action: { id: rule.action.id, config: rule.action.config! },
		})),
	),
	v.check(
		(rules) => {
			const ids = rules.map((rule) => rule.id).filter((id) => id !== "");
			return new Set(ids).size === ids.length;
		},
		() => m.meeting_type_error_rule_duplicate(),
	),
);

/** The rules form (managers): the whole list of the type's rules, replaced as a whole. */
export const SaveRules = v.object({
	id: Id,
	rules: Rules,
});
export type SaveRules = v.InferOutput<typeof SaveRules>;
