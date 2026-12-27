import {
	AccessDenied,
	ActionAbort,
	definePlugin,
	defineServer,
	type PluginId,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
	messageReference,
	sampleMessages,
} from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import type { PeopleExports, PersonField } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

const ID = "builtin:people" as PluginId;
const PHONE = "example:phone" as PluginId;
const ADMIN = { kind: "user", id: "u-admin" } as const;
const READER = { kind: "user", id: "u-reader" } as const;
const VISITOR = { kind: "anonymous" } as const;
const label = messageReference;

/** What the plugin stores, by field and person, and what it does on the next calls. */
const stored = {
	phone: new Map<string, string>(),
	card: new Map<string, string>(),
	shirt: new Map<string, string>(),
	joined: new Map<string, string>(),
};
let broken: "read" | "write" | undefined;

const field = (
	id: keyof typeof stored,
	rest: Partial<PersonField> & Pick<PersonField, "type">,
): PersonField => ({
	id,
	label: label(id),
	read: async (personIds) => {
		if (broken === "read") throw new Error("the store is away");
		return new Map(
			personIds.flatMap((personId) => {
				const value = stored[id].get(personId);
				return value === undefined ? [] : [[personId, value] as const];
			}),
		);
	},
	write: async ({ personId, value }) => {
		if (broken === "write") throw new Error("the store is away");
		if (value === null) stored[id].delete(personId);
		else stored[id].set(personId, value);
	},
	...rest,
});

const phoneManifest = definePlugin({
	id: PHONE,
	version: "1.0.0",
	apiVersion: "^0.0.0",
	title: label("title"),
	description: label("description"),
	dependencies: { required: { "builtin:people": "*" } },
});
const phone = {
	manifest: phoneManifest,
	server: defineServer({
		manifest: phoneManifest,
		actions: {},
		setup: (ctx) => {
			const people = ctx.plugins.get(ID) as PeopleExports;
			people.registerField(
				field("phone", {
					type: "text",
					hint: label("phone_hint"),
					visible: "readers",
					check: ({ value }) =>
						value.startsWith("0") ? undefined : { reason: label("no_zero") },
				}),
			);
			people.registerField(field("card", { type: "multiline" }));
			people.registerField(field("joined", { type: "date" }));
			people.registerField(
				field("shirt", {
					type: "choice",
					options: [
						{ value: "s", label: label("small") },
						{ value: "l", label: label("large") },
					],
				}),
			);
		},
	}),
};

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	host = await createTestHost({
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			phone as never,
		],
		database: databaseFromEnv(database.env),
		users: [
			{
				id: "u-new",
				name: "Nora New",
				email: "nora@example.org",
				locale: "en",
			},
		],
		permits: ({ kind, id }, permission) =>
			kind === "system" ||
			(kind === "user" &&
				(permission === "builtin:people.read" || id === ADMIN.id)),
	});
	return async () => host.close();
});
afterEach(() => {
	broken = undefined;
});

const people = () => host.exportsOf(ID) as PeopleExports;
async function call<T>(
	name: string,
	input: Record<string, unknown>,
	actor: typeof ADMIN | typeof READER = ADMIN,
): Promise<T> {
	const out: unknown = await host
		.db(ID)
		.transaction(async (tx) =>
			host.action(ID, name)!.def.handler(input as never, { db: tx, actor }),
		);
	return out as T;
}
type Card = {
	details?: Record<string, unknown>;
	fields: { key: string; value: string }[];
};
const cardOf = (personId: string, actor?: typeof READER) =>
	call<Card>("getPerson", { personId }, actor);
const valuesOn = (card: Card) =>
	Object.fromEntries(card.fields.map(({ key, value }) => [key, value]));
const guest = async (displayName: string, fields = {}) => {
	const { personId } = await people().createPerson({
		displayName,
		kind: "guest",
	});
	await people().updatePerson(personId, { fields });
	return personId;
};
const audited = async (action: string, subject: string) =>
	(
		await host.admin.unsafe(
			`SELECT data FROM plugin_builtin_people._audit WHERE action = $1 AND subject = $2`,
			[action, subject],
		)
	).map((row) => row["data"] as Record<string, unknown>);

/** Lets a hook of people object for one person until the returned function is called. */
function objecting(point: string, personId: string) {
	let active = true;
	(
		host.hooks as unknown as {
			hooksFor(id: string): {
				collect(p: string, run: (payload: never) => unknown): void;
			};
		}
	)
		.hooksFor(PHONE)
		.collect(`${ID}/${point}`, (payload: Record<string, string>) =>
			active && Object.values(payload)[0] === personId
				? { reason: label("payroll") }
				: undefined,
		);
	return () => {
		active = false;
	};
}

describe("the fields plugins add to people", () => {
	it("stand on the card: all for a manager, the open ones with a value for a reader", async () => {
		const id = await guest("Fiona Field", {
			"example:phone/phone": " 030 1 ",
			"example:phone/card": "A 7",
		});
		const card = await cardOf(id);
		expect(valuesOn(card)).toEqual({
			"example:phone/card": "A 7",
			"example:phone/joined": "",
			"example:phone/phone": "030 1",
			"example:phone/shirt": "",
		});
		expect(card.fields.find(({ key }) => key.endsWith("phone"))).toEqual({
			key: "example:phone/phone",
			label: "phone",
			hint: "phone_hint",
			type: "text",
			options: [],
			value: "030 1",
		});
		expect(card.fields.find(({ key }) => key.endsWith("shirt"))).toMatchObject({
			options: [
				{ value: "s", label: "small" },
				{ value: "l", label: "large" },
			],
		});

		const read = await cardOf(id, READER);
		expect(valuesOn(read)).toEqual({ "example:phone/phone": "030 1" });
		expect(valuesOn(await cardOf(await guest("Empty"), READER))).toEqual({});
	});

	it("are left out while their plugin fails, and the rest of the card stays", async () => {
		const id = await guest("Bruno Broken", { "example:phone/phone": "030" });
		broken = "read";
		expect(await cardOf(id)).toMatchObject({
			displayName: "Bruno Broken",
			fields: [],
		});
	});

	it("are given to other plugins as whoever they act for may see them", async () => {
		const id = await guest("Olga Other", {
			"example:phone/phone": "030",
			"example:phone/card": "B 1",
		});
		const ask = () =>
			people().fieldsOf([{ personId: id }, { personId: "P-0" }]);
		const seen = async (run: () => ReturnType<typeof ask>) =>
			(await run()).map(({ personId, field: key, value, label: name }) => [
				personId,
				key,
				value,
				name.key,
			]);
		const open = [id, "example:phone/phone", "030", "phone"];
		expect(await seen(ask)).toEqual([
			[id, "example:phone/card", "B 1", "card"],
			open,
		]);
		expect(await seen(() => host.as(ADMIN, ask))).toHaveLength(2);
		expect(await seen(() => host.as(READER, ask))).toEqual([open]);
		expect(await seen(() => host.as(VISITOR, ask))).toEqual([]);
	});

	it("are checked by their type and by their plugin before anything is written", async () => {
		const id = await guest("Vera Values");
		const refused = async (fields: Record<string, string>) =>
			call("updatePerson", { personId: id, note: "changed", fields });
		for (const [fields, error, reasons] of [
			[{ "example:phone/none": "x" }, "field-unknown", undefined],
			[{ "example:phone/phone": "a\nb" }, "field-invalid", ["phone"]],
			[{ "example:phone/phone": "0".repeat(201) }, "field-too-long", ["phone"]],
			[{ "example:phone/joined": "1.3.2026" }, "field-invalid", ["joined"]],
			[{ "example:phone/joined": "2026-02-30" }, "field-invalid", ["joined"]],
			[{ "example:phone/shirt": "xl" }, "field-invalid", ["shirt"]],
			[{ "example:phone/phone": "+49" }, "field-denied", ["no_zero"]],
		] as const) {
			expect(await refused(fields)).toEqual({
				ok: false,
				error,
				...(reasons ? { reasons } : {}),
			});
		}
		expect((await cardOf(id)).details).toMatchObject({ note: null });

		await expect(
			people().updatePerson(id, { fields: { "example:phone/phone": "+49" } }),
		).rejects.toThrow("Action refused: no_zero");
		await expect(
			people().updatePerson(id, { fields: { "example:phone/shirt": "xl" } }),
		).rejects.toBeInstanceOf(ActionAbort);
	});

	it("are written with the person's own changes, audited and told once", async () => {
		const id = await guest("Willi Write", { "example:phone/phone": "030" });
		await call("updatePerson", {
			personId: id,
			note: "new",
			fields: {
				"example:phone/phone": "",
				"example:phone/joined": "2026-03-01",
				"example:phone/shirt": "l",
				"example:phone/card": null,
			},
		});
		expect(valuesOn(await cardOf(id))).toEqual({
			"example:phone/card": "",
			"example:phone/joined": "2026-03-01",
			"example:phone/phone": "",
			"example:phone/shirt": "l",
		});
		expect((await audited("person.updated", id)).at(-1)).toEqual({
			before: {
				note: null,
				"example:phone/joined": null,
				"example:phone/phone": "030",
				"example:phone/shirt": null,
			},
			after: {
				note: "new",
				"example:phone/joined": "2026-03-01",
				"example:phone/phone": null,
				"example:phone/shirt": "l",
			},
		});
	});

	it("leave the person as they were when their plugin cannot write", async () => {
		const id = await guest("Rolf Rollback");
		broken = "write";
		await expect(
			call("updatePerson", {
				personId: id,
				note: "lost",
				fields: { "example:phone/phone": "030" },
			}),
		).rejects.toThrow("the store is away");
		expect((await cardOf(id)).details).toMatchObject({ note: null });
	});

	it("move with a merge where the other person has none, and go when somebody is forgotten", async () => {
		const from = await guest("Mia Merge", {
			"example:phone/phone": "030",
			"example:phone/card": "old",
		});
		const into = await guest("Mia M.", { "example:phone/card": "new" });
		await people().mergePeople({ fromPersonId: from, intoPersonId: into });
		await host.deliverEvents();
		expect(stored.phone.get(into)).toBe("030");
		expect(stored.card.get(into)).toBe("new");
		expect(stored.phone.has(from) || stored.card.has(from)).toBe(false);

		await people().forgetPerson(into);
		expect((await cardOf(into)).fields).toEqual([]);
		expect(await people().fieldsOf([{ personId: into }])).toEqual([]);
		await host.deliverEvents();
		expect(stored.phone.has(into) || stored.card.has(into)).toBe(false);
	});

	it("are settled for people who were merged or forgotten while the plugin was off", async () => {
		const from = await guest("Late From");
		const into = await guest("Late Into");
		const gone = await guest("Late Gone");
		await people().mergePeople({ fromPersonId: from, intoPersonId: into });
		await people().forgetPerson(gone);
		await host.deliverEvents();
		stored.phone.set(from, "030").set(gone, "040");
		await host.runJob(ID, "settle-fields", {});
		expect(stored.phone.get(into)).toBe("030");
		expect(stored.phone.has(from) || stored.phone.has(gone)).toBe(false);
	});

	it("stay where they are for somebody who was neither merged nor forgotten", async () => {
		const id = await guest("Stan Still", { "example:phone/phone": "030" });
		const merged = `${ID}/person.merged` as never;
		await host.db(ID).transaction(async (tx) => {
			for (const fromPersonId of [id, "P-0"]) {
				const payload = { fromPersonId, intoPersonId: "P-1" };
				await host.hooks.run(merged, payload as never, { tx } as never);
			}
		});
		await host.deliverEvents();
		expect(stored.phone.get(id)).toBe("030");
	});

	it("without a text count as empty", async () => {
		const id = await guest("Emil Empty");
		stored.phone.set(id, "");
		expect(await people().fieldsOf([{ personId: id }])).toEqual([]);
	});

	it("are part of the person's record in the data sets", async () => {
		const id = await guest("Dana Data", {
			"example:phone/phone": "030",
			"example:phone/shirt": "l",
		});
		const [record] = await host.datasets.export(`${ID}/people`, [id]);
		expect(record!.data).toMatchObject({
			fields: { "example:phone/phone": "030", "example:phone/shirt": "l" },
		});
		const [disclosed] = await host.datasets.disclose(`${ID}/people`, {
			ids: [id],
			subject: { person: [id] },
			locale: "en",
			timeZone: "UTC",
		});
		expect(disclosed!.summary).toContain("030");
		expect(disclosed!.summary).toContain("large");
	});

	it("have columns in the CSV files", async () => {
		const id = await guest("Carl Column", { "example:phone/phone": "030" });
		const file = await call<string>("exportCsv", { file: "people" });
		expect(file.split("\r\n")[0]).toContain(
			"archived,example:phone/card,example:phone/joined,example:phone/phone,example:phone/shirt",
		);
		expect(file).toMatch(/Carl Column,guest,.*,030,/);

		const text = [
			"name,kind,example:phone/phone,example:phone/shirt",
			"Carl Column,guest,030,s",
			"Nina Neu,guest,040,",
			"Nils Neu,guest,,",
			"Bad Number,guest,+49,",
			"Bad Shirt,guest,,xl",
			"Dana Data,guest,+49,",
		].join("\n");
		const report = await call<{
			value: { rows: Record<string, unknown>[] };
		}>("importCsv", { file: "people", text });
		expect(
			report.value.rows.map(({ status, reason, detail, changed }) => [
				status,
				reason ?? changed,
				detail,
			]),
		).toEqual([
			["update", ["example:phone/shirt"], undefined],
			["create", undefined, undefined],
			["create", undefined, undefined],
			["error", "field-denied", "no_zero"],
			["error", "invalid", "example:phone/shirt"],
			["error", "field-denied", "no_zero"],
		]);
		expect(stored.shirt.get(id)).toBe("s");
		const [nina] = await people().listPeople({ query: "Nina Neu" });
		expect(stored.phone.get(nina!.personId)).toBe("040");
	});

	it("need a valid id, and options only for a choice", () => {
		const register = (rest: Partial<PersonField>) => () =>
			people().registerField({
				...field("phone", { type: "text" }),
				...rest,
			});
		expect(register({ id: "Phone Number" })).toThrow(RangeError);
		expect(register({ type: "choice" })).toThrow(RangeError);
		expect(register({ options: [{ value: "a", label: label("a") }] })).toThrow(
			RangeError,
		);
	});
});

describe("a reader of the directory", () => {
	it("gets names, groups and open fields, and never what managers note", async () => {
		const marker = "INTERNAL-9f2c";
		const { personId } = await people().createPerson({
			displayName: "Rita Read",
			kind: "contact",
			handle: "rita",
			email: `${marker}@example.org`,
			note: marker,
			locale: "de",
		});
		await people().updatePerson(personId, {
			fields: { "example:phone/card": marker },
		});
		const { groupId } = await people().createGroup({
			handle: "readers",
			displayName: "Readers",
		});
		await people().addMember(groupId, { personId, role: "chair" });

		const list = await call<{ manages: boolean; people: unknown[] }>(
			"listPeople",
			{ query: "Rita" },
			READER,
		);
		expect(list).toMatchObject({ manages: false, people: [{ personId }] });
		const card = await cardOf(personId, READER);
		expect(card).toEqual({
			personId,
			handle: "rita",
			displayName: "Rita Read",
			kind: "contact",
			archived: false,
			forgotten: false,
			reminders: true,
			fields: [],
			groups: [{ groupId, displayName: "Readers", role: "chair" }],
		});
		expect(JSON.stringify([list, card])).not.toContain(marker);
		// A manager gets it, so the check above looks for something that is there.
		expect(JSON.stringify(await cardOf(personId))).toContain(marker);
		expect(await call("listPeople", {}, ADMIN)).toMatchObject({
			manages: true,
		});
	});
});

describe("plugins that object", () => {
	it.each([
		["merge", "person.before-merge", "person.merged"],
		["forget", "person.before-forget", "person.forgotten"],
	] as const)(
		"to a %s are heard, and an admin goes on with a reason",
		async (kind, point, action) => {
			const id = await guest(`Object ${kind}`);
			const other = await guest(`Other ${kind}`);
			const allow = objecting(point, id);
			const input =
				kind === "merge"
					? { fromPersonId: id, intoPersonId: other }
					: { personId: id };
			const name = kind === "merge" ? "mergePeople" : "forgetPerson";
			expect(await call(name, input)).toEqual({
				ok: false,
				error: `${kind}-denied`,
				reasons: ["payroll"],
			});
			await expect(
				kind === "merge"
					? people().mergePeople({ fromPersonId: id, intoPersonId: other })
					: people().forgetPerson(id),
			).rejects.toThrow("Action refused: payroll");
			expect(
				await call(name, { ...input, overrideReason: " agreed " }),
			).toMatchObject({ ok: true });
			allow();
			expect((await audited(action, id))[0]).toMatchObject({
				overridden: true,
				overrideReason: "agreed",
				denials: ["payroll"],
			});
		},
	);

	it("keep somebody from being forgotten by a retention run", async () => {
		const kept = await guest("Kept Guest");
		const other = await guest("Other Guest");
		const allow = objecting("person.before-forget", kept);
		const purge = () =>
			host.datasets.purge(`${ID}/people`, {
				ids: [kept, other],
				actor: { kind: "system" },
			});
		expect(await purge()).toEqual([other]);
		allow();
		expect(await purge()).toEqual([kept]);
	});
});

describe("what other plugins change", () => {
	it("goes through for a manager and the system, with the checks of the pages", async () => {
		const { personId } = await host.as(ADMIN, () =>
			people().createPerson({
				displayName: "Elsa Export",
				kind: "contact",
				handle: "elsa",
				email: "elsa@example.org",
			}),
		);
		await expect(
			people().createPerson({
				displayName: "Elsa Two",
				kind: "contact",
				handle: "elsa",
			}),
		).rejects.toThrow(
			"Action refused: plugin_builtin_people_refusal_handle_taken",
		);
		await expect(
			people().updatePerson(personId, { email: "not an address" }),
		).rejects.toThrow();
		await people().updatePerson(personId, { note: "via plugin" });
		await people().archivePerson(personId);
		expect(await people().getPerson({ personId })).toMatchObject({
			archived: true,
		});
		await people().restorePerson(personId);
		await people().linkPerson(personId, "u-new");
		expect(await people().userIdOf(personId)).toBe("u-new");
		await expect(people().linkPerson(personId, "u-new")).rejects.toThrow(
			"Action refused: plugin_builtin_people_error_not_linkable",
		);
	});

	it("covers groups and single members, also merged ones", async () => {
		const [a, b, c] = [await guest("A"), await guest("B"), await guest("C")];
		const { groupId } = await people().createGroup({
			handle: "crew",
			displayName: "Crew",
			description: "On board",
		});
		await people().setMembers(groupId, [
			{ personId: a, role: "chair", weight: 2 },
			{ personId: b, weight: 3 },
		]);
		await people().addMember(groupId, { personId: c });
		await people().addMember(groupId, { personId: a, role: "cook" });
		await people().mergePeople({ fromPersonId: b, intoPersonId: a });
		// The two memberships of A count as one, the first.
		await people().addMember(groupId, { personId: c, weight: 5 });
		const weights = () => people().memberWeights(groupId);
		expect(await weights()).toEqual([
			{ personId: a, weight: 1 },
			{ personId: c, weight: 5 },
		]);
		expect(await people().membersOf(groupId, { role: "cook" })).toEqual([
			{ personId: a },
		]);
		await people().removeMember(groupId, b);
		expect(await weights()).toEqual([{ personId: c, weight: 5 }]);
		for (const run of [
			() => people().addMember(groupId, { personId: "P-0" }),
			() => people().removeMember(groupId, "P-0"),
		]) {
			await expect(run()).rejects.toThrow(
				"Action refused: plugin_builtin_people_error_group_member_unknown",
			);
		}

		await people().updateGroup(groupId, { displayName: "The Crew" });
		await people().setGroupArchived(groupId, true);
		expect(await people().listGroups()).not.toContainEqual(
			expect.objectContaining({ groupId }),
		);
		expect(await people().listGroups({ includeArchived: true })).toContainEqual(
			expect.objectContaining({ groupId, displayName: "The Crew" }),
		);
	});

	it("is refused for a reader and a visitor, and a visitor sees no groups", async () => {
		const id = await guest("Safe");
		const changes: (() => Promise<unknown>)[] = [
			() => people().createPerson({ displayName: "X", kind: "guest" }),
			() => people().updatePerson(id, { note: "x" }),
			() => people().archivePerson(id),
			() => people().restorePerson(id),
			() => people().mergePeople({ fromPersonId: id, intoPersonId: "P-1" }),
			() => people().linkPerson(id, "u-new"),
			() => people().forgetPerson(id),
			() => people().createGroup({ handle: "x", displayName: "X" }),
			() => people().updateGroup("g", { displayName: "X" }),
			() => people().setGroupArchived("g", true),
			() => people().setMembers("g", []),
			() => people().addMember("g", { personId: id }),
			() => people().removeMember("g", id),
		];
		for (const actor of [READER, VISITOR]) {
			for (const change of changes) {
				await expect(host.as(actor, change)).rejects.toBeInstanceOf(
					AccessDenied,
				);
			}
		}
		expect(await host.as(VISITOR, () => people().listGroups())).toEqual([]);
		expect(
			(await host.as(READER, () => people().listGroups())).length,
		).toBeGreaterThan(0);
	});
});
