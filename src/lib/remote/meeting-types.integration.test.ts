/*
 * The meeting type admin's remote functions: who may call each one, the typed refusals, the form
 * issues that name a field, and the redirects after a change.
 */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import { startStorage, stopStorage } from "../server/storage/index.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import {
	meetingType,
	pdfTemplate,
	protocol,
} from "../server/db/schema/index.ts";
import { replaceAccessLists } from "../server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import {
	create,
	remove,
	saveAccessLists,
	saveRules,
	saveSettings,
} from "./meeting-types.remote.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
});
afterAll(async () => {
	stopPermissions();
	await stopJobs();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

const admin = {
	user: {
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set([config.auth.groups.adminGroup]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000a2" },
	i18n: { locale: "en" },
};
const chair = {
	user: {
		id: "00000000-0000-4000-8000-0000000000c1",
		name: "Cleo",
		email: "cleo@example.org",
		locale: "en",
		groups: new Set(["chair"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000c2" },
	i18n: { locale: "en" },
};
const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000b1",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
	i18n: { locale: "en" },
};

/** The status and the code of a refused call (an HttpError). */
async function refusalOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown))
			return { status: thrown.status, code: thrown.body.code };
		throw thrown;
	}
	throw new Error("The call was not refused");
}

/** The location of the redirect a call ends with. */
async function redirectOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		throw thrown;
	}
	throw new Error("The call did not redirect");
}

/** Makes a type with a manager group, for the settings form. */
async function typeWithChair(name: string, shortName: string): Promise<string> {
	const [row] = await db()
		.insert(meetingType)
		.values({ name, shortName })
		.returning({ id: meetingType.id });
	await db().transaction((tx) =>
		replaceAccessLists(
			tx,
			row!.id,
			{ public: [], internal: [], editorial: [], manage: ["chair"] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	return row!.id;
}

/** The fields of a settings form that is valid as it stands. */
function settingsFields(id: string, overrides: Record<string, unknown> = {}) {
	return {
		id,
		name: "Board",
		shortName: "BM",
		anonymousRead: "on",
		indexing: "inherit",
		recurrence: {
			enabled: "",
			freq: "WEEKLY",
			interval: "1",
			weekdays: ["MO"],
			ordinal: "1",
			weekday: "MO",
			date: "2027-01-04",
			time: "19:30",
			end: "never",
			until: "",
			count: "",
		},
		defaultStartTime: "19:30",
		defaultDuration: "90",
		agendaStart: [{ title: "Welcome", content: "" }],
		agendaEnd: [],
		fields: [],
		...overrides,
	};
}

describe("creating a meeting type", () => {
	it("answers a member with forbidden and an anonymous visitor with unauthenticated", async () => {
		const form = { name: "Forbidden", shortName: "Fb" };
		expect(
			await refusalOf(submitForm(create, form, { locals: member as never })),
		).toEqual({ status: 403, code: "forbidden" });
		expect(await refusalOf(submitForm(create, form, {}))).toEqual({
			status: 401,
			code: "unauthenticated",
		});
	});

	it("redirects to the new type's settings, and refuses a taken name as a field problem", async () => {
		const location = await redirectOf(
			submitForm(
				create,
				{ name: "Fresh Board", shortName: "FB" },
				{
					locals: admin as never,
				},
			),
		);
		expect(location).toMatch(/^\/meeting-types\/[0-9a-f-]{36}$/);

		const outcome = await submitForm(
			create,
			{ name: "Fresh Board", shortName: "Other" },
			{ locals: admin as never },
		);
		expect(outcome.issues).toEqual([
			{
				message: "Another meeting type already has this name.",
				path: ["name"],
			},
		]);
		const short = await submitForm(
			create,
			{ name: "Other board", shortName: "fb" },
			{ locals: admin as never },
		);
		expect(short.issues?.[0]?.path).toEqual(["shortName"]);
	});

	it("reports an invalid short name without writing", async () => {
		const outcome = await submitForm(
			create,
			{ name: "Bad", shortName: "not valid!" },
			{ locals: admin as never },
		);
		expect(outcome.issues?.[0]).toMatchObject({ path: ["shortName"] });
	});
});

describe("saving settings", () => {
	it("saves the settings for a manager of the type and refuses anyone else", async () => {
		const id = await typeWithChair("Managed", "Mg");
		const outcome = await submitForm(saveSettings, settingsFields(id), {
			locals: chair as never,
		});
		expect(outcome.result).toEqual({ saved: true });
		const row = await db().query.meetingType.findFirst({ where: { id } });
		expect(row).toMatchObject({
			name: "Board",
			shortName: "BM",
			anonymousRead: true,
			defaultDuration: expect.anything(),
			agendaStart: [{ title: "Welcome" }],
		});

		expect(
			await refusalOf(
				submitForm(saveSettings, settingsFields(id), {
					locals: member as never,
				}),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});

	it("selects a PDF template, and none again, and refuses one that does not exist", async () => {
		const id = await typeWithChair("Templated", "Tp");
		const [template] = await db()
			.insert(pdfTemplate)
			.values({ name: "Mine" })
			.returning({ id: pdfTemplate.id });
		const select = (templateId: string) =>
			submitForm(
				saveSettings,
				settingsFields(id, { name: "Templated", shortName: "Tp", templateId }),
				{
					locals: chair as never,
				},
			);
		await select(template!.id);
		expect(
			(await db().query.meetingType.findFirst({ where: { id } }))!.templateId,
		).toBe(template!.id);
		await select("");
		expect(
			(await db().query.meetingType.findFirst({ where: { id } }))!.templateId,
		).toBeNull();
		expect(
			await refusalOf(select("00000000-0000-4000-8000-000000000009")),
		).toEqual({ status: 404, code: "template-not-found" });
	});

	it("returns the field problems of the settings form and stores nothing", async () => {
		const id = await typeWithChair("Invalid", "Iv");
		const outcome = await submitForm(
			saveSettings,
			settingsFields(id, {
				name: "",
				defaultDuration: "0",
				agendaStart: [{ title: "", content: "Only text" }],
			}),
			{ locals: admin as never },
		);
		const paths = outcome.issues?.map((issue) => issue.path[0]) ?? [];
		expect(paths).toEqual(
			expect.arrayContaining(["name", "defaultDuration", "agendaStart"]),
		);
		const row = await db().query.meetingType.findFirst({ where: { id } });
		expect(row?.name).toBe("Invalid");
	});

	it("refuses a name or short name that another type has, and stores nothing", async () => {
		await db()
			.insert(meetingType)
			.values({ name: "Taken Name", shortName: "TakenShort" });
		const id = await typeWithChair("Clashing", "Ck");

		const byName = await submitForm(
			saveSettings,
			settingsFields(id, { name: "Taken Name", shortName: "Ck" }),
			{ locals: admin as never },
		);
		expect(byName.issues).toEqual([
			{
				message: "Another meeting type already has this name.",
				path: ["name"],
			},
		]);

		const byShortName = await submitForm(
			saveSettings,
			settingsFields(id, { name: "Clashing", shortName: "takenshort" }),
			{ locals: admin as never },
		);
		expect(byShortName.issues?.[0]).toMatchObject({ path: ["shortName"] });

		const row = await db().query.meetingType.findFirst({ where: { id } });
		expect(row).toMatchObject({ name: "Clashing", shortName: "Ck" });
	});

	it("names a recurrence the rule cannot take", async () => {
		const id = await typeWithChair("Repeats", "Rp");
		const outcome = await submitForm(
			saveSettings,
			settingsFields(id, {
				recurrence: {
					...settingsFields(id).recurrence,
					enabled: "on",
					weekdays: [],
				},
			}),
			{ locals: admin as never },
		);
		expect(outcome.issues).toEqual([
			{
				message:
					"The repeat is not valid. Check the weekdays, the interval, the end and the start.",
				path: ["recurrence"],
			},
		]);
	});

	it("denies a type that does not exist, even to an admin (the policy denies unknown types)", async () => {
		expect(
			await refusalOf(
				submitForm(
					saveSettings,
					settingsFields("00000000-0000-4000-8000-0000000000fa"),
					{ locals: admin as never },
				),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});
});

describe("access lists", () => {
	it("are replaced by an admin, and refused for a manager", async () => {
		const id = await typeWithChair("Lists", "Ls");
		const fields = {
			id,
			access: { public: ["member"], internal: ["board"] },
		};
		expect(
			(await submitForm(saveAccessLists, fields, { locals: admin as never }))
				.result,
		).toEqual({ saved: true });
		const rows = await db().query.meetingTypeAccess.findMany({
			where: { typeId: id },
		});
		expect(rows.map((row) => `${row.level}:${row.groupName}`).sort()).toEqual([
			"internal:board",
			"public:member",
		]);
		expect(
			await refusalOf(
				submitForm(saveAccessLists, fields, { locals: chair as never }),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});

	it("clear every list when the form sends none, as a form with no entries does", async () => {
		const id = await typeWithChair("Cleared", "Cl");
		await submitForm(
			saveAccessLists,
			{ id, access: { public: ["member"] } },
			{ locals: admin as never },
		);
		expect(
			(await submitForm(saveAccessLists, { id }, { locals: admin as never }))
				.result,
		).toEqual({ saved: true });
		expect(
			await db().query.meetingTypeAccess.findMany({ where: { typeId: id } }),
		).toEqual([]);
	});
});

describe("deleting a meeting type", () => {
	it("refuses a type with protocols with a typed error", async () => {
		const [row] = await db()
			.insert(meetingType)
			.values({ name: "Used", shortName: "Us" })
			.returning({ id: meetingType.id });
		await db()
			.insert(protocol)
			.values({ slug: "us-2027-01-04", typeId: row!.id });
		expect(
			await refusalOf(
				submitForm(remove, { id: row!.id }, { locals: admin as never }),
			),
		).toEqual({ status: 409, code: "meeting-type-has-protocols" });
	});

	it("deletes a type without protocols and redirects to the list", async () => {
		const [row] = await db()
			.insert(meetingType)
			.values({ name: "Spare", shortName: "Sp" })
			.returning({ id: meetingType.id });
		const location = await redirectOf(
			submitForm(remove, { id: row!.id }, { locals: admin as never }),
		);
		expect(location).toBe("/meeting-types?deleted=1");
		expect(
			await db().query.meetingType.findFirst({ where: { id: row!.id } }),
		).toBeUndefined();
	});

	it("refuses a member", async () => {
		expect(
			await refusalOf(
				submitForm(
					remove,
					{ id: "00000000-0000-4000-8000-0000000000fb" },
					{
						locals: member as never,
					},
				),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});
});

/** A rule row as the rules form sends it. */
function ruleRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "",
		enabled: "on",
		remove: "",
		kind: "before-start",
		minutes: "15",
		action: "core/lock-agenda",
		...overrides,
	};
}

describe("saving rules", () => {
	it("stores the rules with new identifiers, drops the rows marked for removal, and audits the change", async () => {
		const id = await typeWithChair("Ruled", "Ru");
		const outcome = await submitForm(
			saveRules,
			{
				id,
				rules: [
					ruleRow(),
					ruleRow({ enabled: "", minutes: "0", kind: "on-create" }),
					ruleRow({ remove: "on", id: "gone" }),
				],
			},
			{ locals: chair as never },
		);
		expect(outcome.result).toEqual({ saved: true });
		const row = await db().query.meetingType.findFirst({ where: { id } });
		const rules = row!.rules as {
			id: string;
			enabled: boolean;
			trigger: { kind: string; offset?: string };
		}[];
		expect(rules).toHaveLength(2);
		expect(rules[0]).toMatchObject({
			enabled: true,
			trigger: { kind: "before-start", offset: "PT15M" },
		});
		expect(rules[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(rules[1]).toMatchObject({
			enabled: false,
			trigger: { kind: "on-create" },
		});
		expect(rules[1]).not.toHaveProperty("trigger.offset");
		const audit = await db().query.auditLog.findMany({
			where: { action: "core:meeting-type.updated", targetId: id },
		});
		expect(audit.length).toBeGreaterThan(0);
	});

	it("keeps the identifier of an existing rule", async () => {
		const id = await typeWithChair("Kept", "Kp");
		await submitForm(
			saveRules,
			{ id, rules: [ruleRow({ id: "rule-7" })] },
			{ locals: chair as never },
		);
		const row = await db().query.meetingType.findFirst({ where: { id } });
		expect((row!.rules as { id: string }[])[0]!.id).toBe("rule-7");
	});

	it("refuses anyone who may not manage the type", async () => {
		const id = await typeWithChair("Guarded", "Gd");
		expect(
			await refusalOf(
				submitForm(
					saveRules,
					{ id, rules: [ruleRow()] },
					{
						locals: member as never,
					},
				),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});

	it("returns the problems of the rules form and stores nothing", async () => {
		const id = await typeWithChair("Broken", "Bk");
		const badKind = await submitForm(
			saveRules,
			{ id, rules: [ruleRow({ kind: "at-noon" })] },
			{ locals: chair as never },
		);
		expect(badKind.issues?.length).toBeGreaterThan(0);
		const badOffset = await submitForm(
			saveRules,
			{ id, rules: [ruleRow({ minutes: "-5" })] },
			{ locals: chair as never },
		);
		expect(badOffset.issues?.length).toBeGreaterThan(0);
		const duplicate = await submitForm(
			saveRules,
			{ id, rules: [ruleRow({ id: "same" }), ruleRow({ id: "same" })] },
			{ locals: chair as never },
		);
		expect(duplicate.issues?.map((issue) => issue.message)).toEqual([
			"Two rules have the same identifier. Save again.",
		]);
		const unknownAction = await submitForm(
			saveRules,
			{ id, rules: [ruleRow({ action: "plugin:none/nothing" })] },
			{ locals: chair as never },
		);
		expect(unknownAction.issues?.map((issue) => issue.message)).toEqual([
			"Choose an action.",
		]);
		const row = await db().query.meetingType.findFirst({ where: { id } });
		expect(row?.rules).toEqual([]);
	});
});
