import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { Temporal } from "#lib/time/temporal.ts";
import { MeetingTypeRef } from "./meeting-type-ref.schema.ts";
import {
	CreateMeetingType,
	SaveAccessLists,
	SaveMeetingTypeSettings,
	SaveRules,
} from "./meeting-types.schema.ts";

useLocale("en");

const id = "00000000-0000-4000-8000-0000000000b1";
const ruleId = "0b8a1f7e-6c1d-4f5e-9a3b-2d4c6e8f0a1b";

const MAIL_CONFIG = {
	recipients: [{ target: "board@example.org" }],
	templates: { en: { subject: "Invitation", body: "Agenda" } },
};

// No bundled plugin declares a trigger, so the catalogue gets one of a sample plugin.
const QUORUM = "example:quorum/reached";
vi.mock("#lib/rules/catalogue.ts", async (original) => {
	const catalogue = await original<typeof import("#lib/rules/catalogue.ts")>();
	return {
		...catalogue,
		ruleTrigger: (id: string) =>
			id === "example:quorum/reached"
				? { config: v.object({ least: v.number() }), owner: "example:quorum" }
				: catalogue.ruleTrigger(id),
	};
});

/** A rules-form row, as the editor posts it. */
const ruleRow = (patch: Record<string, unknown> = {}) => ({
	id: "",
	enabled: "on",
	kind: "before-start",
	minutes: "15",
	action: "core/lock-agenda",
	config: "{}",
	...patch,
});

/** The messages of the issues a schema reports, in order. */
function messagesOf(schema: v.GenericSchema, input: unknown): string[] {
	const result = v.safeParse(schema, input);
	return result.success ? [] : result.issues.map((issue) => issue.message);
}

/** A complete settings form, to change one value at a time. */
function settingsForm(overrides: Record<string, unknown> = {}) {
	return {
		id,
		name: "Board",
		shortName: "BRD",
		anonymousRead: "",
		indexing: "inherit",
		defaultStartTime: "",
		defaultDuration: "",
		agendaStart: [],
		agendaEnd: [],
		fields: [],
		...overrides,
	};
}

describe("CreateMeetingType", () => {
	it("trims the name and the short name", () => {
		expect(
			v.parse(CreateMeetingType, { name: "  Board  ", shortName: " BRD " }),
		).toEqual({ name: "Board", shortName: "BRD" });
	});

	it("refuses an empty name with the name message", () => {
		expect(
			messagesOf(CreateMeetingType, { name: "   ", shortName: "BRD" }),
		).toEqual([m.meeting_type_error_name_required()]);
	});

	it("refuses a name longer than 80 characters", () => {
		expect(
			messagesOf(CreateMeetingType, { name: "x".repeat(81), shortName: "BRD" }),
		).toEqual([m.meeting_type_error_name_length()]);
	});

	it("accepts a name of exactly 80 characters", () => {
		expect(
			messagesOf(CreateMeetingType, { name: "x".repeat(80), shortName: "BRD" }),
		).toEqual([]);
	});

	it("refuses a short name with characters outside the pattern", () => {
		expect(
			messagesOf(CreateMeetingType, { name: "Board", shortName: "B R D" }),
		).toEqual([m.meeting_type_error_short_name()]);
	});
});

describe("MeetingTypeRef", () => {
	it("refuses an id that is not a UUID", () => {
		expect(messagesOf(MeetingTypeRef, { id: "not-a-uuid" })).toHaveLength(1);
	});
});

describe("SaveAccessLists", () => {
	it("trims the group names and keeps each level's list", () => {
		expect(
			v.parse(SaveAccessLists, {
				id,
				access: { public: [" members "], manage: ["chair", "board"] },
			}),
		).toEqual({
			id,
			access: {
				public: ["members"],
				internal: [],
				editorial: [],
				manage: ["chair", "board"],
			},
		});
	});

	it("reads a missing access object as no lists", () => {
		expect(v.parse(SaveAccessLists, { id })).toEqual({
			id,
			access: { public: [], internal: [], editorial: [], manage: [] },
		});
	});

	it("refuses a group name longer than 200 characters", () => {
		expect(
			messagesOf(SaveAccessLists, {
				id,
				access: { public: ["g".repeat(201)] },
			}),
		).toEqual([m.meeting_type_error_group_length()]);
	});

	it("refuses an empty group name", () => {
		expect(
			messagesOf(SaveAccessLists, { id, access: { internal: ["  "] } }),
		).toHaveLength(1);
	});
});

describe("SaveMeetingTypeSettings", () => {
	it("parses a complete form into the stored values", () => {
		const parsed = v.parse(
			SaveMeetingTypeSettings,
			settingsForm({
				anonymousRead: "on",
				indexing: "noindex",
				defaultStartTime: "18:30",
				defaultDuration: "90",
				templateId: "00000000-0000-4000-8000-000000000001",
			}),
		);
		expect(parsed.templateId).toBe("00000000-0000-4000-8000-000000000001");
		expect(parsed.anonymousRead).toBe(true);
		expect(parsed.indexing).toBe("noindex");
		expect(parsed.defaultStartTime?.toString()).toBe("18:30:00");
		expect(parsed.defaultDuration?.toString()).toBe("PT90M");
		expect(parsed.recurrence).toBeNull();
	});

	it("refuses an indexing value outside the choices", () => {
		expect(
			messagesOf(SaveMeetingTypeSettings, settingsForm({ indexing: "maybe" })),
		).toEqual([m.meeting_type_error_indexing()]);
	});

	it("reads the checkbox as false when it is missing", () => {
		expect(v.parse(SaveMeetingTypeSettings, settingsForm()).anonymousRead).toBe(
			false,
		);
	});
});

describe("default start time", () => {
	it("is null when empty and a plain time when valid", () => {
		expect(
			v.parse(SaveMeetingTypeSettings, settingsForm({ defaultStartTime: " " }))
				.defaultStartTime,
		).toBeNull();
		expect(
			v.parse(
				SaveMeetingTypeSettings,
				settingsForm({ defaultStartTime: "07:05" }),
			).defaultStartTime,
		).toEqual(Temporal.PlainTime.from("07:05"));
	});

	it("refuses an hour outside the day", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({ defaultStartTime: "25:00" }),
			),
		).toEqual([m.meeting_type_error_default_start()]);
	});
});

describe("default duration", () => {
	it("is null when empty", () => {
		expect(
			v.parse(SaveMeetingTypeSettings, settingsForm({ defaultDuration: "" }))
				.defaultDuration,
		).toBeNull();
	});

	it("refuses zero, negative-looking and non-numeric values", () => {
		for (const value of ["0", "-5", "1.5", "abc"]) {
			expect(
				messagesOf(
					SaveMeetingTypeSettings,
					settingsForm({ defaultDuration: value }),
				),
			).toEqual([m.meeting_type_error_default_duration()]);
		}
	});
});

describe("agenda", () => {
	it("drops blank rows, trims the rest and omits empty content", () => {
		const parsed = v.parse(
			SaveMeetingTypeSettings,
			settingsForm({
				agendaStart: [
					{ title: "  Welcome ", content: "" },
					{ title: "", content: "" },
					{ title: "Minutes", content: " Read them " },
				],
			}),
		);
		expect(parsed.agendaStart).toEqual([
			{ title: "Welcome" },
			{ title: "Minutes", content: "Read them" },
		]);
	});

	it("refuses a row with content but no title", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({ agendaEnd: [{ title: "", content: "Notes" }] }),
			),
		).toEqual([m.meeting_type_error_agenda_title()]);
	});

	it("reads a missing agenda as empty", () => {
		const form: Record<string, unknown> = settingsForm();
		delete form.agendaStart;
		delete form.agendaEnd;
		expect(v.parse(SaveMeetingTypeSettings, form)).toMatchObject({
			agendaStart: [],
			agendaEnd: [],
		});
	});
});

describe("fields", () => {
	it("drops blank rows and keeps options only for enums", () => {
		const parsed = v.parse(
			SaveMeetingTypeSettings,
			settingsForm({
				fields: [
					{ key: "", kind: "text", label: { en: " " } },
					{
						key: " location ",
						kind: "text",
						required: "on",
						label: { en: "Location", de_DE: " Ort " },
					},
					{
						key: "room",
						kind: "enum",
						label: { en: "Room" },
						options: [
							{ value: " a ", label: { en: "Room A", de_DE: "" } },
							{ value: "", label: { en: "ignored" } },
						],
					},
				],
			}),
		);
		expect(parsed.fields).toEqual([
			{
				key: "location",
				kind: "text",
				required: true,
				label: { en: "Location", "de-DE": "Ort" },
			},
			{
				key: "room",
				kind: "enum",
				required: false,
				label: { en: "Room" },
				options: [{ value: "a", label: { en: "Room A" } }],
			},
		]);
		expect(parsed.fields[0]).not.toHaveProperty("options");
	});

	it("refuses a key that is not a valid front-matter key", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({
					fields: [{ key: "Bad Key", kind: "text", label: { en: "x" } }],
				}),
			),
		).toEqual([m.meeting_type_error_field()]);
	});

	it("refuses an unknown kind", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({
					fields: [{ key: "room", kind: "colour", label: { en: "x" } }],
				}),
			),
		).toEqual([m.meeting_type_error_field()]);
	});

	it("refuses a field without any label", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({
					fields: [{ key: "room", kind: "text", label: { en: "  " } }],
				}),
			),
		).toEqual([m.meeting_type_error_field()]);
	});

	it("refuses two fields with the same key", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({
					fields: [
						{ key: "room", kind: "text", label: { en: "A" } },
						{ key: "room", kind: "number", label: { en: "B" } },
					],
				}),
			),
		).toEqual([m.meeting_type_error_field_duplicate()]);
	});
});

describe("recurrence", () => {
	it("rethrows a bug in the recurrence code instead of reporting it as a field problem", async () => {
		// Form values cannot reach a non-rule error, so the recurrence module is replaced for this test.
		vi.resetModules();
		vi.doMock("@tingbok/plugin-sdk/recurrence", async (importOriginal) => ({
			...(await importOriginal<
				typeof import("@tingbok/plugin-sdk/recurrence")
			>()),
			recurrenceFromForm: () => {
				throw new TypeError("a bug");
			},
		}));
		const fresh = await import("./meeting-types.schema.ts");
		expect(() =>
			v.safeParse(
				fresh.SaveMeetingTypeSettings,
				settingsForm({
					recurrence: {
						enabled: "on",
						freq: "WEEKLY",
						weekdays: ["MO"],
						date: "2026-12-07",
						time: "18:30",
						end: "never",
					},
				}),
			),
		).toThrow(TypeError);
		vi.doUnmock("@tingbok/plugin-sdk/recurrence");
	});

	it("is null when the repeat is not ticked", () => {
		expect(
			v.parse(
				SaveMeetingTypeSettings,
				settingsForm({ recurrence: { enabled: "" } }),
			).recurrence,
		).toBeNull();
	});

	it("stores a weekly rule when the repeat is ticked", () => {
		const parsed = v.parse(
			SaveMeetingTypeSettings,
			settingsForm({
				recurrence: {
					enabled: "on",
					freq: "WEEKLY",
					interval: "1",
					weekdays: ["TU", "MO"],
					date: "2026-12-07",
					time: "18:30",
					end: "never",
				},
			}),
		);
		expect(parsed.recurrence?.rrule).toContain("BYDAY=MO,TU");
		expect(parsed.recurrence?.dtstart).toBe("2026-12-07T18:30:00");
	});

	it("refuses a weekly rule without a weekday", () => {
		expect(
			messagesOf(
				SaveMeetingTypeSettings,
				settingsForm({
					recurrence: {
						enabled: "on",
						freq: "WEEKLY",
						weekdays: [],
						date: "2026-12-07",
						time: "18:30",
					},
				}),
			),
		).toEqual([m.meeting_type_error_recurrence()]);
	});
});

describe("the rules form", () => {
	it("stores a core rule with no config, and a plugin rule with its parsed config", () => {
		const parsed = v.parse(SaveRules, {
			id: ruleId,
			rules: [
				ruleRow(),
				ruleRow({
					action: "builtin:mail/send-invitation",
					config: JSON.stringify(MAIL_CONFIG),
				}),
			],
		});
		expect(parsed.rules).toEqual([
			{
				id: "",
				trigger: { kind: "before-start", offset: "PT15M" },
				action: { id: "core/lock-agenda", config: {} },
				enabled: true,
			},
			{
				id: "",
				trigger: { kind: "before-start", offset: "PT15M" },
				action: { id: "builtin:mail/send-invitation", config: MAIL_CONFIG },
				enabled: true,
			},
		]);
	});

	it("drops a row marked for removal", () => {
		const parsed = v.parse(SaveRules, {
			id: ruleId,
			rules: [ruleRow({ remove: "on" })],
		});
		expect(parsed.rules).toEqual([]);
	});

	it("stores a plugin's trigger with its config, and none for core's", () => {
		const trigger = JSON.stringify({ least: 5 });
		const parsed = v.parse(SaveRules, {
			id: ruleId,
			rules: [
				ruleRow({ kind: QUORUM, minutes: "0", triggerConfig: trigger }),
				ruleRow({ triggerConfig: trigger }),
			],
		});
		expect(parsed.rules.map((rule) => rule.trigger)).toEqual([
			{ kind: QUORUM, config: { least: 5 } },
			{ kind: "before-start", offset: "PT15M" },
		]);
		for (const triggerConfig of ["[1]", '{"least":"many"}']) {
			expect(
				messagesOf(SaveRules, {
					id: ruleId,
					rules: [ruleRow({ kind: QUORUM, triggerConfig })],
				}),
			).toHaveLength(1);
		}
	});

	it("refuses a trigger and an action that no plugin declares, but lets their rule be removed", () => {
		const gone = { kind: "gone:plugin/seen", action: "gone:plugin/act" };
		const issues = v.safeParse(SaveRules, {
			id: ruleId,
			rules: [ruleRow(gone)],
		}).issues!;
		expect(issues.map((issue) => v.getDotPath(issue))).toEqual([
			"rules.0.kind",
			"rules.0.action",
		]);
		const removed = { id: ruleId, rules: [ruleRow({ ...gone, remove: "on" })] };
		expect(v.parse(SaveRules, removed).rules).toEqual([]);
	});

	it("asks for a trigger and an action when a row has none", () => {
		expect(
			messagesOf(SaveRules, {
				id: ruleId,
				rules: [ruleRow({ kind: undefined, action: undefined })],
			}),
		).toHaveLength(2);
	});

	it("refuses a config that is not an object, and one its action's schema refuses", () => {
		for (const config of [
			"[1]",
			"not json",
			JSON.stringify({
				recipients: [{ target: "x@example.org" }],
				templates: {},
			}),
		]) {
			const result = v.safeParse(SaveRules, {
				id: ruleId,
				rules: [ruleRow({ action: "builtin:mail/send-invitation", config })],
			});
			expect(result.success, config).toBe(false);
		}
	});
});
