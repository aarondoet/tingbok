/*
 * The CSV import and export of people and of group memberships. An import first makes a plan, a report per
 * row and the changes to make, without writing. The preview shows that plan; the import makes it again
 * under a lock and carries it out, so both follow the same rules and a repeated import changes nothing.
 */
import type { PluginDb, UserRecord, Users } from "@tingbok/plugin-sdk";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as v from "valibot";
import {
	type CsvRow,
	type CsvTable,
	MEMBERSHIP_COLUMNS,
	parseCsv,
	PEOPLE_COLUMNS,
	writeCsv,
} from "./csv.ts";
import {
	type Candidate,
	Directory,
	type Group,
	type Match,
	type Target,
} from "./csv-directory.ts";
import { type Fields, fieldValue } from "./fields.ts";
import { isHandle } from "./handles.ts";
import {
	MAX_WEIGHT,
	peopleGroup,
	peopleGroupMember,
	person,
	PERSON_KINDS,
	type PersonKind,
} from "./schema.ts";
import type { PeopleService } from "./service.ts";
import type { PersonRef } from "./types.ts";

export const CSV_FILES = ["people", "memberships"] as const;
export type CsvFile = (typeof CSV_FILES)[number];

export const ROW_STATUSES = ["create", "update", "skipped", "error"] as const;
export type RowStatus = (typeof ROW_STATUSES)[number];

/** Why a row is skipped or refused; the codes name the messages the interface shows. */
export const ROW_REASONS = [
	// skipped
	"unchanged",
	"archived",
	"archived-in-file",
	"forgotten",
	"group-archived",
	// refused
	"overflow",
	"no-identity",
	"invalid",
	"too-long",
	"duplicate",
	"group-handle",
	"handle-differs",
	"ambiguous-email",
	"ambiguous-name",
	"kind-differs",
	"email-taken",
	"name-missing",
	"member-email-missing",
	"account-missing",
	"account-ambiguous",
	"account-linked",
	"group-missing",
	"group-is-person",
	"group-name-missing",
	"person-unknown",
	"field-denied",
] as const;
export type RowReason = (typeof ROW_REASONS)[number];

export type RowReport = {
	row: number;
	status: RowStatus;
	/** Whom the row is about: the name, or what the row has instead. */
	label: string;
	/** The handle of the group of a membership. */
	group?: string;
	reason?: RowReason;
	/** What the reason is about: a column, a row or a name. */
	detail?: string;
	/** The columns an update changes. */
	changed?: string[];
};

export type ImportReport = {
	rows: RowReport[];
	ignoredColumns: string[];
	/** The handles of the groups the import creates. */
	newGroups: string[];
};

type PeopleCells = CsvRow<(typeof PEOPLE_COLUMNS)[number]>["cells"];
type PeopleTable = Extract<CsvTable<string>, { ok: true }>;
/** The values of extra fields by their key, which is also the name of their column. */
type FieldPatch = Record<string, string>;
type Verdict = Omit<RowReport, "row" | "label" | "group">;

const skipped = (reason: RowReason): Verdict => ({ status: "skipped", reason });
const refused = (reason: RowReason, detail?: string): Verdict => ({
	status: "error",
	reason,
	...(detail === undefined ? {} : { detail }),
});

/** The most characters of a cell, as in the forms of the pages. */
const LIMITS: Readonly<Record<string, number>> = {
	name: 200,
	email: 254,
	locale: 35,
	note: 2000,
	role: 100,
	group_name: 200,
};
const Email = v.pipe(v.string(), v.email());
const YES_NO = new Map([
	["yes", true],
	["true", true],
	["1", true],
	["no", false],
	["false", false],
	["0", false],
]);
const yesNo = (value: string) => YES_NO.get(value.toLowerCase());
const handleOf = (cell: string | undefined) =>
	cell?.replace(/^@/, "").toLowerCase();
const kindOf = (cell: string | undefined) =>
	cell?.toLowerCase() as PersonKind | undefined;

const isYesNo = (value: string) => yesNo(value) !== undefined;
const isHandleCell = (value: string) => isHandle(handleOf(value)!);
/** What a cell of these columns must look like. */
const FORMS: Readonly<Record<string, (value: string) => boolean>> = {
	handle: isHandleCell,
	group: isHandleCell,
	email: (value) => v.is(Email, value),
	kind: (value) => (PERSON_KINDS as readonly string[]).includes(kindOf(value)!),
	reminders: isYesNo,
	archived: isYesNo,
	weight: (value) =>
		/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_WEIGHT,
};

/** What is wrong with the cells themselves: a value that is too long or that its column does not take. */
function cellProblem(
	cells: Partial<Record<string, string>>,
): Verdict | undefined {
	for (const [column, value] of Object.entries(cells) as [string, string][]) {
		if (value.length > (LIMITS[column] ?? Infinity)) {
			return refused("too-long", column);
		}
		if (FORMS[column]?.(value) === false) return refused("invalid", column);
	}
	return undefined;
}

/** Why a row about this person changes nothing or is refused, whatever it says. */
function personProblem(target: Target): Verdict | undefined {
	if (target.forgotten) return skipped("forgotten");
	if (target.archived) return skipped("archived");
	return undefined;
}

const matchProblem = (match: Extract<Match, { type: "error" }>) =>
	refused(match.error, match.detail);

/** A stored text as the parser would read it back, so that spaces and line ends are no change. */
const readBack = (text: string | null) =>
	(text ?? "").replace(/\r\n?/g, "\n").trim();

// ---- People --------------------------------------------------------------------------------------

type PersonPatch = Parameters<PeopleService["updatePerson"]>[2];
type NewPerson = {
	displayName: string;
	handle?: string;
	email?: string;
	locale?: string;
	note?: string;
	reminders?: boolean;
	fields: FieldPatch;
} & ({ kind: "guest" | "contact" } | { kind: "member"; account: UserRecord });

type PeoplePlan = {
	report: ImportReport;
	creates: NewPerson[];
	updates: { personId: string; patch: PersonPatch }[];
};

/** The changes a row makes to a person: the cells that say something new about them. */
function patchOf(
	cells: PeopleCells,
	{ target, source }: Candidate,
): { patch: PersonPatch; changed: string[] } {
	const patch: PersonPatch = {};
	const changed: string[] = [];
	const take = (
		column: "name" | "email" | "locale" | "note",
		field: "displayName" | "email" | "locale" | "note",
	) => {
		const value = cells[column];
		if (value === undefined) return;
		const key = (text: string) =>
			column === "email" ? text.toLowerCase() : text;
		// What a merged record already said is not news about the person it was merged into.
		if (
			[target, source].some(
				(record) => key(readBack(record[field])) === key(value),
			)
		)
			return;
		patch[field] = value;
		changed.push(column);
	};
	take("name", "displayName");
	take("email", "email");
	take("locale", "locale");
	take("note", "note");
	const reminders = cells.reminders && yesNo(cells.reminders);
	if (
		typeof reminders === "boolean" &&
		reminders !== target.reminders &&
		reminders !== source.reminders
	) {
		patch.reminders = reminders;
		changed.push("reminders");
	}
	return { patch, changed };
}

async function planPeople(
	table: PeopleTable,
	directory: Directory,
	users: Users,
	fields: Fields,
): Promise<PeoplePlan> {
	const creates: NewPerson[] = [];
	const updates: PeoplePlan["updates"] = [];
	const columns = fields
		.list()
		.filter(({ key }) => table.rows.some(({ cells }) => cells[key]));
	const values = await fields.valuesOf(directory.ids(), columns);

	/**
	 * The new values of a row for the extra fields, or why one of them is refused. Without a person every value
	 * is new.
	 */
	async function fieldsOf(
		cells: Partial<Record<string, string>>,
		personId?: string,
	): Promise<Verdict | { patch: FieldPatch }> {
		const patch: FieldPatch = {};
		for (const field of columns) {
			const cell = cells[field.key];
			if (!cell) continue;
			const next = fieldValue(field, cell);
			if ("problem" in next) return refused(next.problem, field.key);
			const value = next.value!;
			if (personId && values.get(personId)?.[field.key] === value) continue;
			const denial = await fields.denialOf(field, value, personId);
			if (denial) return refused("field-denied", denial.reason());
			patch[field.key] = value;
		}
		return { patch };
	}

	async function update(
		row: number,
		cells: PeopleCells,
		candidate: Candidate,
	): Promise<Verdict> {
		const { target, source } = candidate;
		const problem = personProblem(target);
		if (problem) return problem;
		if (target.row !== undefined) {
			return refused("duplicate", String(target.row));
		}
		if (cells.kind && kindOf(cells.kind) !== source.kind) {
			return refused("kind-differs", source.kind);
		}
		const { patch, changed } = patchOf(cells, candidate);
		const holder = patch.email
			? directory.emailHolder(patch.email, target)
			: undefined;
		if (holder) return refused("email-taken", holder.displayName);
		const extra = await fieldsOf(cells, target.id!);
		if (!("patch" in extra)) return extra;
		if (Object.keys(extra.patch).length > 0) {
			patch.fields = extra.patch;
			changed.push(...Object.keys(extra.patch));
		}
		target.row = row;
		if (changed.length === 0) return skipped("unchanged");
		directory.addKeys(candidate, {
			...(patch.email ? { email: patch.email } : {}),
			...(patch.displayName ? { name: patch.displayName } : {}),
		});
		// Only a person of the registry has no row yet: the import's own ones have theirs.
		updates.push({ personId: target.id!, patch });
		return { status: "update", changed };
	}

	/** The account a new member belongs to, or why there is none. */
	async function accountOf(email: string | undefined) {
		if (!email) return refused("member-email-missing");
		const accounts = (await users.search(email, { limit: 50 })).filter(
			(user) => user.email.toLowerCase() === email.toLowerCase(),
		);
		const [account] = accounts;
		if (!account) return refused("account-missing");
		if (accounts.length > 1) return refused("account-ambiguous");
		const holder = directory.byAccount(account.id);
		return holder ? refused("account-linked", holder.displayName) : { account };
	}

	async function create(row: number, cells: PeopleCells): Promise<Verdict> {
		const kind = kindOf(cells.kind) ?? "guest";
		const handle = handleOf(cells.handle);
		const reminders = cells.reminders ? yesNo(cells.reminders) : undefined;
		let account: UserRecord | undefined;
		if (kind === "member") {
			const found = await accountOf(cells.email);
			if (!("account" in found)) return found;
			account = found.account;
		}
		const displayName = cells.name ?? account?.name;
		if (!displayName) return refused("name-missing");
		const extra = await fieldsOf(cells);
		if (!("patch" in extra)) return extra;
		directory.add(
			{
				handle: handle ?? null,
				displayName,
				kind,
				email: cells.email ?? null,
				locale: cells.locale ?? null,
				note: cells.note ?? null,
				reminders: reminders ?? true,
				archived: false,
				forgotten: false,
				row,
			},
			account?.id,
		);
		creates.push({
			displayName,
			...(handle ? { handle } : {}),
			...(cells.email ? { email: cells.email } : {}),
			...(cells.locale ? { locale: cells.locale } : {}),
			...(cells.note ? { note: cells.note } : {}),
			...(reminders === undefined ? {} : { reminders }),
			fields: extra.patch,
			...(account
				? { kind: "member" as const, account }
				: { kind: kind as "guest" | "contact" }),
		});
		return { status: "create" };
	}

	async function verdictOf({
		row,
		cells,
		overflow,
	}: (typeof table.rows)[number]): Promise<Verdict> {
		if (overflow) return refused("overflow");
		const problem = cellProblem(cells);
		if (problem) return problem;
		if (!cells.handle && !cells.email && !cells.name) {
			return refused("no-identity");
		}
		if (cells.archived && yesNo(cells.archived)) {
			return skipped("archived-in-file");
		}
		const match = directory.match({
			handle: handleOf(cells.handle),
			email: cells.email,
			name: cells.name,
			kind: kindOf(cells.kind),
		});
		if (match.type === "error") return matchProblem(match);
		return match.type === "found"
			? update(row, cells, match.candidate)
			: create(row, cells);
	}

	const rows: RowReport[] = [];
	// One after the other: a row sees the people of the rows before it.
	for (const entry of table.rows) {
		const { row, cells } = entry;
		rows.push({ row, label: labelOf(cells), ...(await verdictOf(entry)) });
	}
	return {
		report: { rows, ignoredColumns: table.ignored, newGroups: [] },
		creates,
		updates,
	};
}

function labelOf(cells: { name?: string; handle?: string; email?: string }) {
	const { name, handle, email } = cells;
	return name ?? (handle ? `@${handleOf(handle)}` : (email ?? ""));
}

// ---- Group memberships ---------------------------------------------------------------------------

type Member = { personId: string; role: string | null; weight: number | null };

type MembershipPlan = {
	report: ImportReport;
	groups: {
		/** Absent for a group the import creates. */
		groupId?: string;
		handle: string;
		displayName: string;
		members: Map<string, Member>;
	}[];
};

/** The members of these groups under the people they were merged into, in their order. */
async function membersOf(
	db: PluginDb,
	groupIds: readonly string[],
): Promise<Map<string, Map<string, Member>>> {
	const rows = await db
		.select({
			groupId: peopleGroupMember.groupId,
			personId: person.id,
			mergedInto: person.mergedInto,
			role: peopleGroupMember.role,
			weight: peopleGroupMember.weight,
		})
		.from(peopleGroupMember)
		.innerJoin(person, eq(person.id, peopleGroupMember.personId))
		.where(inArray(peopleGroupMember.groupId, [...groupIds]))
		.orderBy(asc(peopleGroupMember.position), asc(person.id));
	const members = new Map(
		groupIds.map((id) => [id, new Map<string, Member>()]),
	);
	for (const { groupId, personId, mergedInto, role, weight } of rows) {
		const root = mergedInto ?? personId;
		const group = members.get(groupId)!;
		if (!group.has(root)) group.set(root, { personId: root, role, weight });
	}
	return members;
}

async function planMemberships(
	table: Extract<CsvTable<(typeof MEMBERSHIP_COLUMNS)[number]>, { ok: true }>,
	directory: Directory,
	db: PluginDb,
): Promise<MembershipPlan> {
	const named = [
		...new Set(table.rows.map(({ cells }) => handleOf(cells.group))),
	].flatMap((handle) => directory.groupOf(handle ?? "") ?? []);
	const current = await membersOf(
		db,
		named.map((group) => group.id),
	);
	/** The name a file gives a new group: the first valid one, so it need not be repeated. */
	const nameOf = (handle: string) =>
		table.rows.find(
			({ cells }) =>
				handleOf(cells.group) === handle &&
				cells.group_name &&
				!cellProblem({ group_name: cells.group_name }),
		)?.cells.group_name;

	const changes = new Map<string, MembershipPlan["groups"][number]>();
	const seen = new Map<string, number>();

	function verdictOf({
		row,
		cells,
		overflow,
	}: (typeof table.rows)[number]): Verdict {
		if (overflow) return refused("overflow");
		const problem = cellProblem(cells);
		if (problem) return problem;
		const handle = handleOf(cells.group);
		if (!handle) return refused("group-missing");
		if (!cells.handle && !cells.email && !cells.name) {
			return refused("no-identity");
		}
		const group: Group | undefined = directory.groupOf(handle);
		if (group?.archivedAt) return skipped("group-archived");
		const holder = directory.byHandle(handle);
		if (holder) return refused("group-is-person", holder.displayName);
		const displayName = group?.displayName ?? nameOf(handle);
		if (!displayName) return refused("group-name-missing");

		const match = directory.match({
			handle: handleOf(cells.handle),
			email: cells.email,
			name: cells.name,
		});
		if (match.type === "error") return matchProblem(match);
		if (match.type === "none") return refused("person-unknown");
		const { target } = match.candidate;
		const idle = personProblem(target);
		if (idle) return idle;
		const personId = target.id!;
		const key = `${handle} ${personId}`;
		const earlier = seen.get(key);
		if (earlier !== undefined) return refused("duplicate", String(earlier));
		seen.set(key, row);

		const members =
			changes.get(handle)?.members ??
			(group ? current.get(group.id)! : new Map<string, Member>());
		const member = members.get(personId);
		const role = cells.role ?? member?.role ?? null;
		// A weight of 1 is stored as none.
		const weight = cells.weight
			? Number(cells.weight)
			: (member?.weight ?? null);
		const changed = [
			...(readBack(role) === readBack(member?.role ?? null) ? [] : ["role"]),
			...((weight ?? 1) === (member?.weight ?? 1) ? [] : ["weight"]),
		];
		if (member && changed.length === 0) return skipped("unchanged");
		members.set(personId, { personId, role, weight });
		changes.set(handle, {
			...(group ? { groupId: group.id } : {}),
			handle,
			displayName,
			members,
		});
		return member ? { status: "update", changed } : { status: "create" };
	}

	const rows = table.rows.map((entry): RowReport => {
		const { row, cells } = entry;
		const group = handleOf(cells.group);
		return {
			row,
			label: labelOf(cells),
			...(group ? { group } : {}),
			...verdictOf(entry),
		};
	});
	const groups = [...changes.values()];
	return {
		report: {
			rows,
			ignoredColumns: table.ignored,
			newGroups: groups
				.filter((group) => group.groupId === undefined)
				.map((group) => group.handle),
		},
		groups,
	};
}

// ---- The import and the export ---------------------------------------------------------------------

export type CsvFailure = Extract<CsvTable<string>, { ok: false }>;
export type CsvResult = { ok: true; value: ImportReport } | CsvFailure;

/** How many rows have each status, for the audit entry. */
const countsOf = ({ rows }: ImportReport) =>
	Object.fromEntries(
		ROW_STATUSES.map((status) => [
			status,
			rows.filter((row) => row.status === status).length,
		]),
	);

export function createCsv({
	service,
	fields,
	users,
	audit,
}: {
	service: PeopleService;
	fields: Fields;
	users: Users;
	audit: (
		tx: PluginDb,
		entry: { action: string; data: Record<string, unknown> },
	) => Promise<void>;
}) {
	/** The columns of the people file: the registry's own, and one for each extra field. */
	const peopleColumns = (): string[] => [
		...PEOPLE_COLUMNS,
		...fields.list().map((field) => field.key),
	];

	/** What importing the file would do; writes nothing. */
	async function preview(
		db: PluginDb,
		file: CsvFile,
		text: string,
	): Promise<CsvResult> {
		if (file === "people") {
			const table = parseCsv(text, peopleColumns());
			if (!table.ok) return table;
			const directory = await Directory.load(db);
			const { report } = await planPeople(table, directory, users, fields);
			return { ok: true, value: report };
		}
		const table = parseCsv(text, MEMBERSHIP_COLUMNS);
		if (!table.ok) return table;
		const directory = await Directory.load(db);
		const { report } = await planMemberships(table, directory, db);
		return { ok: true, value: report };
	}

	async function applyPeople(tx: PluginDb, { creates, updates }: PeoplePlan) {
		// Those with a handle of their own come first, before a new member's handle is made from the account.
		const ordered = [
			...creates.filter((input) => input.handle),
			...creates.filter((input) => !input.handle),
		];
		// The values of extra fields are out of reach of this transaction, so they come when all else is done.
		const later: (() => Promise<void>)[] = [];
		for (const { fields: extra, ...input } of ordered) {
			let created: PersonRef;
			if (input.kind === "member") {
				const { account, kind, email, ...rest } = input;
				void [kind, email];
				created = await service.createMember(tx, account, rest);
			} else {
				created = await service.createPerson(tx, input);
			}
			await service.updatePerson(
				tx,
				created.personId,
				{ fields: extra },
				later,
			);
		}
		for (const { personId, patch } of updates) {
			await service.updatePerson(tx, personId, patch, later);
		}
		for (const write of later) await write();
	}

	async function applyMemberships(tx: PluginDb, { groups }: MembershipPlan) {
		for (const { groupId, handle, displayName, members } of groups) {
			const id =
				groupId ??
				(await service.createGroup(tx, { handle, displayName })).groupId;
			await service.setMembers(
				tx,
				id,
				[...members.values()].map(({ personId, role, weight }) => ({
					personId,
					role: role ?? undefined,
					weight: weight ?? undefined,
				})),
			);
		}
	}

	/**
	 * Imports the file in the given transaction: every row that is not skipped or refused. It throws a
	 * `PeopleError` when someone changed the registry in a way that contradicts the plan.
	 */
	async function run(
		tx: PluginDb,
		file: CsvFile,
		text: string,
	): Promise<CsvResult> {
		// raw-sql: a transaction-scoped advisory lock, so that two imports of one list do not both create its people; Drizzle has no helper for it.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext('builtin:people/csv-import'))`, // raw-sql: see above.
		);
		let report: ImportReport;
		if (file === "people") {
			const table = parseCsv(text, peopleColumns());
			if (!table.ok) return table;
			const plan = await planPeople(
				table,
				await Directory.load(tx),
				users,
				fields,
			);
			await applyPeople(tx, plan);
			report = plan.report;
		} else {
			const table = parseCsv(text, MEMBERSHIP_COLUMNS);
			if (!table.ok) return table;
			// The groups are locked before their members are read, as saving a group's members does.
			await tx
				.select({ id: peopleGroup.id })
				.from(peopleGroup)
				.orderBy(asc(peopleGroup.id))
				.for("update");
			const directory = await Directory.load(tx);
			const plan = await planMemberships(table, directory, tx);
			await applyMemberships(tx, plan);
			report = plan.report;
		}
		await audit(tx, {
			action: "csv.imported",
			data: { file, ...countsOf(report) },
		});
		return { ok: true, value: report };
	}

	async function exportPeople(db: PluginDb) {
		const rows = await db
			.select()
			.from(person)
			.where(and(isNull(person.mergedInto), isNull(person.forgottenAt)))
			.orderBy(asc(person.displayName), asc(person.id));
		const values = await fields.valuesOf(rows.map((row) => row.id));
		return rows.map((row) => ({
			...values.get(row.id),
			handle: row.handle,
			name: row.displayName,
			kind: row.kind,
			email: row.email,
			locale: row.locale,
			note: row.note,
			reminders: row.reminders ? "yes" : "no",
			archived: row.archivedAt ? "yes" : "no",
		}));
	}

	async function exportMemberships(db: PluginDb) {
		const groups = await db
			.select()
			.from(peopleGroup)
			.where(isNull(peopleGroup.archivedAt))
			.orderBy(asc(peopleGroup.displayName), asc(peopleGroup.id));
		const members = await membersOf(
			db,
			groups.map((group) => group.id),
		);
		// Read after the members, so that it knows every one of them.
		const directory = await Directory.load(db);
		return groups.flatMap((group) =>
			[...members.get(group.id)!.values()].flatMap((member) => {
				const target = directory.byId(member.personId);
				if (target.forgotten) return [];
				return {
					group: group.handle,
					group_name: group.displayName,
					handle: target.handle,
					email: target.email,
					name: target.displayName,
					role: member.role,
					weight: member.weight === null ? null : String(member.weight),
				};
			}),
		);
	}

	/** The file with everything the import reads back, and the audit entry of the export. */
	async function write(tx: PluginDb, file: CsvFile): Promise<string> {
		const people = file === "people" ? await exportPeople(tx) : undefined;
		const memberships = people ? [] : await exportMemberships(tx);
		await audit(tx, {
			action: "csv.exported",
			data: { file, count: (people ?? memberships).length },
		});
		return people
			? writeCsv(peopleColumns(), people)
			: writeCsv(MEMBERSHIP_COLUMNS, memberships);
	}

	return { preview, run, write };
}
