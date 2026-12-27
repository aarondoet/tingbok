/*
 * A fake of the actions of `builtin:people` for component tests: an in-memory registry behind the
 * `ActionCaller` of the client runtime. It records every call, and a test can make an action refuse or fail.
 */
type Person = {
	personId: string;
	handle?: string;
	displayName: string;
	kind: "member" | "guest" | "contact";
	archived: boolean;
	forgotten: boolean;
	email: string | null;
	locale: string | null;
	note: string | null;
	reminders: boolean;
	userId: string | null;
	mergedInto: string | null;
};
type FieldDto = {
	key: string;
	label: string;
	hint?: string;
	type: "text" | "multiline" | "date" | "choice";
	options: { value: string; label: string }[];
	value: string;
};
type Group = {
	groupId: string;
	handle: string;
	displayName: string;
	description?: string;
	archived: boolean;
	reminders: boolean;
	members: { personId: string; role: string | null; weight?: number | null }[];
};

export type PeopleFake = ReturnType<typeof createPeopleFake>;

export function createPeopleFake({
	manages = true,
	fields = [],
}: {
	/** Whether the reader manages the people, or only reads the directory. */
	manages?: boolean;
	/** The extra fields of everybody's card. */
	fields?: FieldDto[];
} = {}) {
	const people: Person[] = [
		{
			personId: "P-1",
			handle: "jane",
			displayName: "Jane Doe",
			kind: "member",
			archived: false,
			forgotten: false,
			email: "jane@example.org",
			locale: "en",
			note: "chair",
			reminders: true,
			userId: "u-1",
			mergedInto: null,
		},
		{
			personId: "P-2",
			displayName: "Gerda Guest",
			kind: "guest",
			archived: false,
			forgotten: false,
			email: null,
			locale: null,
			note: "likes cake",
			reminders: true,
			userId: null,
			mergedInto: null,
		},
	];
	const groups: Group[] = [
		{
			groupId: "g-1",
			handle: "executive",
			displayName: "Executive",
			description: "The board",
			archived: false,
			reminders: true,
			members: [{ personId: "P-1", role: "chair", weight: 3 }],
		},
	];
	const calls: { name: string; input: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded as given
	const refusals = new Map<string, unknown[]>();
	let failing: { status: number } | undefined;
	let next = 3;

	const summary = (p: Person) => {
		const { email, locale, note, reminders, userId, mergedInto, ...rest } = p;
		void [email, locale, note, reminders, userId, mergedInto];
		return rest;
	};
	const find = (id: string) => people.find((p) => p.personId === id);

	/** Queues a result for the next call of `name` instead of the fake's own. */
	function refuseNext(name: string, result: unknown) {
		refusals.set(name, [...(refusals.get(name) ?? []), result]);
	}

	async function call(
		_plugin: string,
		name: string,
		input: any, // eslint-disable-line @typescript-eslint/no-explicit-any -- inputs are as the page sends them
	): Promise<unknown> {
		calls.push({ name, input });
		if (failing) throw Object.assign(new Error("failed"), failing);
		const queued = refusals.get(name)?.shift();
		if (queued !== undefined) return queued;
		const ok = (value: unknown = null) => ({ ok: true, value });
		switch (name) {
			case "listPeople":
				return {
					manages,
					people: people
						.filter((p) => !p.mergedInto)
						.filter((p) => input.includeArchived || !p.archived)
						.filter((p) => !input.kinds?.length || input.kinds.includes(p.kind))
						.filter(
							(p) =>
								!input.query ||
								p.displayName.toLowerCase().includes(input.query.toLowerCase()),
						)
						.map(summary),
				};
			case "pickPeople":
				return {
					people: people
						.filter((p) => !p.archived)
						.filter((p) =>
							p.displayName
								.toLowerCase()
								.includes((input.query ?? "").toLowerCase()),
						)
						.map(summary),
					groups: input.includeGroups
						? groups.map((g) => ({
								groupId: g.groupId,
								handle: g.handle,
								displayName: g.displayName,
								archived: g.archived,
							}))
						: [],
				};
			case "getPerson": {
				const p = find(input.personId);
				if (!p) return null;
				const { email, locale, note, userId } = p;
				return {
					...summary(p),
					reminders: p.reminders,
					...(manages
						? {
								details: {
									badges: [{ label: "Desk", text: "12" }],
									email,
									locale,
									note,
									userId,
								},
							}
						: {}),
					fields: p.forgotten ? [] : fields,
					groups: groups
						.filter((g) =>
							g.members.some((member) => member.personId === p.personId),
						)
						.map((g) => ({
							groupId: g.groupId,
							displayName: g.displayName,
							role: g.members.find((member) => member.personId === p.personId)!
								.role,
						})),
				};
			}
			case "similarPeople":
				return people
					.filter(
						(p) =>
							p.displayName.toLowerCase() ===
							input.displayName.trim().toLowerCase(),
					)
					.map((p) => ({ ...summary(p), note: p.note ?? undefined }));
			case "createPerson": {
				const personId = `P-${next++}`;
				people.push({
					personId,
					displayName: input.displayName,
					kind: input.kind,
					archived: false,
					forgotten: false,
					email: input.email ?? null,
					locale: null,
					note: input.note ?? null,
					reminders: true,
					userId: null,
					mergedInto: null,
					...(input.handle ? { handle: input.handle } : {}),
				});
				return ok({ personId });
			}
			case "updatePerson": {
				const p = find(input.personId)!;
				Object.assign(
					p,
					Object.fromEntries(
						Object.entries(input).filter(
							([key]) => key !== "personId" && key !== "fields",
						),
					),
				);
				for (const field of fields) {
					field.value = input.fields?.[field.key] ?? field.value;
				}
				return ok();
			}
			case "archivePerson":
				find(input.personId)!.archived = true;
				return ok();
			case "restorePerson":
				find(input.personId)!.archived = false;
				return ok();
			case "mergePeople":
				find(input.fromPersonId)!.mergedInto = input.intoPersonId;
				return ok({ personId: input.intoPersonId });
			case "linkPerson": {
				const p = find(input.personId)!;
				p.kind = "member";
				p.userId = input.userId;
				return ok();
			}
			case "forgetPerson": {
				const p = find(input.personId)!;
				Object.assign(p, {
					forgotten: true,
					email: null,
					note: null,
					locale: null,
					displayName: p.personId,
				});
				return ok();
			}
			case "exportPerson":
				return ok({
					filename: `${input.personId}.zip`,
					zip: btoa("PK-zip"),
					others: 0,
					internal: 0,
					notIncluded: [],
				});
			case "searchAccounts":
				return [
					{
						id: "u-9",
						name: "Zoe Account",
						username: "zoe",
						email: "zoe@example.org",
					},
				].filter((a) =>
					a.name.toLowerCase().includes(input.query.toLowerCase()),
				);
			case "listGroups":
				return groups.map((g) => ({
					groupId: g.groupId,
					handle: g.handle,
					displayName: g.displayName,
					archived: g.archived,
				}));
			case "getGroup": {
				const g = groups.find((entry) => entry.groupId === input.groupId);
				if (!g) return null;
				return {
					groupId: g.groupId,
					handle: g.handle,
					displayName: g.displayName,
					...(g.description ? { description: g.description } : {}),
					archived: g.archived,
					reminders: g.reminders,
					members: g.members.map((member) => ({
						...summary(find(member.personId)!),
						role: member.role,
						weight: member.weight ?? null,
					})),
				};
			}
			case "createGroup": {
				const groupId = `g-${next++}`;
				groups.push({
					groupId,
					handle: input.handle,
					displayName: input.displayName,
					archived: false,
					reminders: true,
					members: [],
					...(input.description ? { description: input.description } : {}),
				});
				return ok({ groupId });
			}
			case "setGroupMembers":
				groups.find((g) => g.groupId === input.groupId)!.members =
					input.members.map(
						(member: { personId: string; role?: string; weight?: number }) => ({
							personId: member.personId,
							role: member.role ?? null,
							weight: member.weight ?? null,
						}),
					);
				return ok();
			case "setGroupArchived":
				groups.find((g) => g.groupId === input.groupId)!.archived =
					input.archived;
				return ok();
			case "previewCsv":
			case "importCsv": {
				// One new row per line after the header, named by its first cell.
				const lines = (input.text as string).trim().split("\n").slice(1);
				return ok({
					rows: lines.map((line, index) => ({
						row: index + 2,
						status: "create",
						label: line.split(",")[0],
					})),
					ignoredColumns: [],
					newGroups: [],
				});
			}
			case "exportCsv":
				return "\uFEFFhandle,name\r\n";
			default:
				throw new Error(`The fake has no action ${name}`);
		}
	}

	return {
		call,
		calls,
		people,
		groups,
		refuseNext,
		/** Makes every call fail with this status until `recover`. */
		failWith(status: number) {
			failing = { status };
		},
		recover() {
			failing = undefined;
		},
		named: (name: string) => calls.filter((entry) => entry.name === name),
	};
}
