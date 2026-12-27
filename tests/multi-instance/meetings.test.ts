import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:meetings` on two instances: a draft with a meeting block is compiled on both at once. The compile
 * is serialised per protocol, so the block gets one number, the meeting is recorded once, and the planned
 * protocol it creates is created once, whichever instance runs the compile hook. The calendar events of a type's
 * coming protocols follow its name, its settings and its access lists, whichever instance they were changed on.
 * Other plugins hear once that a meeting is planned or moved, also when both instances report the change.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
});

// raw-sql: a meeting type and a draft protocol of it, the parents of the meeting rows.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Meetings', 'MT') RETURNING id`;
await announceMeetingType([a!, b!], type!.id as string);
const typeId = type!.id as string;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id, status, drafted_at)
	VALUES (${`mtg-${randomUUID().slice(0, 8)}-2999-01-01`}, ${typeId}, 'draft', now())
	RETURNING id`;
const protocolId = protocol!.id as string;

/**
 * Activates the meetings plugin on an instance (the test route's admin command). The people and attendance
 * plugins stay on: the route cannot disable people while attendance depends on it.
 */
async function activate(url: string, ...others: string[]): Promise<void> {
	const plugins = [
		"builtin:people",
		"builtin:attendance",
		...others,
		"builtin:meetings",
	];
	const response = await fetch(
		`${url}/test/plugin-pages?${new URLSearchParams({ active: plugins.join(",") })}`,
	);
	expect(response.status).toBe(200);
}

/** Writes a meeting block's text into the protocol, as an editor's update does. */
async function append(url: string, text: string): Promise<void> {
	const response = await fetch(
		`${url}/test/collab?${new URLSearchParams({ op: "append", protocol: protocolId, key: "source", at: "end", text })}`,
	);
	expect(response.status).toBe(200);
}

/** Compiles the protocol on an instance; answers the compile's status. */
async function compile(url: string): Promise<string> {
	const response = await fetch(
		`${url}/test/meetings?${new URLSearchParams({ op: "compile", protocol: protocolId })}`,
	);
	expect(response.status).toBe(200);
	return ((await response.json()) as { status: string }).status;
}

/** The meeting rows of the protocol. */
const meetings = () =>
	database.sql`
		SELECT id, planned_protocol_id
		FROM plugin_builtin_meetings.meeting
		WHERE source_protocol_id = ${protocolId}`;

/** The planned protocols created for the protocol's meetings, by their origin keys. */
const planned = () =>
	database.sql`
		SELECT id, origin_key
		FROM protocol
		WHERE origin_key LIKE ${`builtin:meetings/meeting:%`}`;

it("compiles a meeting block once on two instances, and plans its protocol once", async () => {
	for (const { url } of [a!, b!]) await activate(url, "builtin:calendar");
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:meetings");
	});

	// Plan the next meeting at each compile of a draft, on the type.
	const patch = encodeURIComponent(JSON.stringify({ createAtCompile: true }));
	const set = await fetch(
		`${a!.url}/test/meetings?op=type-settings&type=${typeId}&patch=${patch}`,
	);
	expect(set.status).toBe(200);

	await append(
		a!.url,
		"\n```meeting\ndate: 2999-03-01 18:00\ntitle: Board\nlocation: Room 2\n```\n",
	);
	await until(async () => {
		const response = await fetch(
			`${a!.url}/test/collab?${new URLSearchParams({ op: "read", protocol: protocolId, key: "source" })}`,
		);
		const { text } = (await response.json()) as { text: string };
		return text.includes("2999-03-01");
	});

	// Both instances compile the draft at once.
	const statuses = await Promise.all([compile(a!.url), compile(b!.url)]);
	expect(
		statuses.every((status) => status === "compiled" || status === "skipped"),
	).toBe(true);

	// The compile hook runs through the outbox, on whichever instance delivers it.
	await until(async () => (await planned()).length === 1);
	await new Promise((resolve) => setTimeout(resolve, 2_000));

	const rows = await meetings();
	expect(rows).toHaveLength(1);
	expect(rows[0]!.planned_protocol_id).not.toBeNull();
	expect(await planned()).toEqual([
		{
			id: rows[0]!.planned_protocol_id,
			origin_key: `builtin:meetings/meeting:${rows[0]!.id as string}`,
		},
	]);

	// Other plugins hear of the planned meeting once, and once that it moved, however many instances say so.
	const plannedId = rows[0]!.planned_protocol_id as string;
	const told = async (event: string) =>
		(
			await database.sql`
				SELECT payload FROM event_outbox
				WHERE name = ${`builtin:meetings/meeting.${event}`} AND payload->>'protocolId' = ${plannedId}`
		).map((row) => row.payload as unknown);
	const meeting = { protocolId: plannedId, typeId, location: "Room 2" };
	const before = { date: "2999-03-01 18:00", location: "Room 2" };
	await until(async () => (await told("planned")).length > 0);
	const call = async (url: string, query: Record<string, string>) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({ protocol: plannedId, type: typeId, ...query })}`,
		);
		expect(response.status).toBe(200);
	};
	await call(a!.url, { op: "move", date: "2999-03-08 18:00" });
	await Promise.all(
		[a!, b!, a!, b!, a!, b!].map(({ url }) => call(url, { op: "indexed" })),
	);
	const reports = () => database.sql`
		SELECT d.state FROM outbox_delivery d JOIN event_outbox e ON e.id = d.event_id
		WHERE e.name = 'core:document.indexed' AND e.payload->>'protocolId' = ${plannedId}
			AND e.payload->>'upToId' = '0'`;
	await until(async () => {
		const states = await reports();
		return (
			states.length >= 6 && states.every((row) => row.state === "delivered")
		);
	});
	await until(async () => (await told("moved")).length > 0);
	expect(await told("planned")).toEqual([
		{ ...meeting, date: "2999-03-01 18:00" },
	]);
	expect(await told("moved")).toEqual([
		{ ...meeting, date: "2999-03-08 18:00", from: before },
	]);
	// The calendar event starts when the text of the planned protocol says, before the meeting begins too.
	await until(async () => {
		const [event] = await database.sql`
			SELECT payload FROM plugin_builtin_calendar.source_event
			WHERE source_key = ${`builtin:meetings/meeting:${plannedId}`}`;
		return JSON.stringify(event?.payload ?? "").includes("2999-03-08T18:00");
	});
});

it("serialises an approval set on two instances at once: one row, and each change audited once", async () => {
	await activate(a!.url);
	await activate(b!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:meetings");
	});
	// raw-sql: a published protocol with its frozen public text, as publishing leaves it.
	const [minutes] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown,
			published_markdown_public, starts_at_local)
		VALUES (${`mtg-${randomUUID().slice(0, 8)}-2999-01-01`}, ${typeId}, 'published', now(), now(),
			${"## Budget\n"}, ${"## Budget\n"}, '2999-01-01 19:00:00')
		RETURNING id`;
	const minutesId = minutes!.id as string;
	const approve = async (url: string, input: Record<string, unknown>) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({ op: "approval", input: JSON.stringify({ protocolId: minutesId, ...input }) })}`,
		);
		expect(response.status).toBe(200);
	};

	// Each round, both instances set the same approval at once; the rounds alternate between the two kinds.
	const rounds = 8;
	for (let round = 0; round < rounds; round++) {
		const input =
			round % 2 === 0
				? { kind: "meeting", date: "2999-02-01" }
				: { kind: "circulation", reference: "Vote" };
		await Promise.all([approve(a!.url, input), approve(b!.url, input)]);
	}

	const rows = await database.sql`
		SELECT kind FROM plugin_builtin_meetings.approval WHERE protocol_id = ${minutesId}`;
	expect(rows).toHaveLength(1);
	// raw-sql: the plugin's own audit log, read as the migrating login. Once a minute the relay moves its oldest
	// entries into the audit log, also during this test, so both are read, in one statement.
	const audited = await database.sql`
		SELECT metadata AS data, 0 AS waiting, seq, NULL AS id FROM audit_log
		WHERE action = 'builtin:meetings.approval.changed' AND target_id = ${minutesId}
		UNION ALL
		SELECT data, 1, 0, id::text FROM plugin_builtin_meetings._audit
		WHERE action = 'approval.changed' AND subject = ${minutesId}
		ORDER BY waiting, seq, id`;
	const states = audited.map((row) => (row.data as { state: string }).state);
	// Under the protocol's lock the second write of a round sees the first one and changes nothing.
	expect(states).toEqual(
		Array.from({ length: rounds }, (_, round) =>
			round % 2 === 0 ? "approved" : "circulation",
		),
	);
	expect(rows[0]!.kind).toBe("circulation");
});

it("lets the calendar events of coming protocols follow the type's settings, changed on two instances at once", async () => {
	for (const { url } of [a!, b!]) await activate(url, "builtin:calendar");
	// raw-sql: a type of its own with two coming protocols and one that is over, which no hook has seen.
	const [own] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Events', 'EV') RETURNING id`;
	const ownId = own!.id as string;
	await announceMeetingType([a!, b!], ownId);
	const added = await database.sql`
		INSERT INTO protocol (slug, type_id, status, starts_at_local)
		VALUES ('ev-2999-01-01', ${ownId}, 'planned', '2999-01-01 19:00:00'),
			('ev-2999-02-01', ${ownId}, 'planned', '2999-02-01 19:00:00'),
			('ev-2000-01-01', ${ownId}, 'planned', '2000-01-01 19:00:00')
		RETURNING id, slug`;
	const coming = added
		.filter((row) => (row.slug as string).startsWith("ev-2999"))
		.map((row) => `builtin:meetings/meeting:${row.id as string}`)
		.sort();
	const set = async (url: string, patch: Record<string, unknown>) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({ op: "type-settings", type: ownId, patch: JSON.stringify(patch) })}`,
		);
		expect(response.status).toBe(200);
	};
	/** The events of the type's protocols, as the calendar plugin holds them. */
	const events = async () =>
		(
			await database.sql`
				SELECT source_key, audience, removed FROM plugin_builtin_calendar.source_event
				WHERE source_key IN ${database.sql(added.map((row) => `builtin:meetings/meeting:${row.id as string}`))}
				ORDER BY source_key`
		).map((row) => ({ ...row }));
	const settled = (groups: string[], removed: boolean) =>
		until(async () => {
			const found = await events();
			return (
				found.length === coming.length &&
				found.every(
					(event) =>
						event.removed === removed &&
						(event.audience as { groups: string[] }).groups.join() ===
							groups.join(),
				)
			);
		}, 30_000);

	await set(a!.url, { calendarAudience: "groups", calendarGroups: ["board"] });
	await settled(["board"], false);
	expect((await events()).map((event) => event.source_key)).toEqual(coming);

	// Both instances change the groups at once: the events end with whichever was stored last.
	await Promise.all([
		set(a!.url, { calendarGroups: ["staff"] }),
		set(b!.url, { calendarGroups: ["guests"] }),
	]);
	// raw-sql: the type's stored settings, which the events must match.
	const [row] = await database.sql`
		SELECT plugin_config FROM meeting_type WHERE id = ${ownId}`;
	const { calendarGroups } = (
		row!.plugin_config as Record<string, { calendarGroups: string[] }>
	)["builtin:meetings"]!;
	await settled(calendarGroups, false);

	await set(b!.url, { pushToCalendars: false });
	await settled(calendarGroups, true);
});

it("lets the calendar events of coming protocols follow the type's access lists, changed on two instances at once", async () => {
	for (const { url } of [a!, b!]) await activate(url, "builtin:calendar");
	// raw-sql: a type of its own with a coming protocol and one that is over, which no hook has seen.
	const [own] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Access', 'AX') RETURNING id`;
	const ownId = own!.id as string;
	await announceMeetingType([a!, b!], ownId);
	const added = await database.sql`
		INSERT INTO protocol (slug, type_id, status, starts_at_local)
		VALUES ('ax-2999-01-01', ${ownId}, 'planned', '2999-01-01 19:00:00'),
			('ax-2000-01-01', ${ownId}, 'planned', '2000-01-01 19:00:00')
		RETURNING id, slug`;
	const keyOf = (slug: string) =>
		`builtin:meetings/meeting:${added.find((row) => row.slug === slug)!.id as string}`;
	const readBy = async (url: string, groups: string[]) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({ op: "access", type: ownId, public: groups.join(",") })}`,
		);
		expect(response.status).toBe(200);
	};
	/** The audiences of the events of the type's protocols, by source key. */
	const audiences = async () =>
		Object.fromEntries(
			(
				await database.sql`
					SELECT source_key, audience FROM plugin_builtin_calendar.source_event
					WHERE source_key IN ${database.sql([keyOf("ax-2999-01-01"), keyOf("ax-2000-01-01")])}`
			).map((row) => [row.source_key as string, row.audience as unknown]),
		);
	const settled = (audience: Record<string, unknown>) =>
		vi.waitFor(
			async () =>
				expect(await audiences()).toEqual({
					[keyOf("ax-2999-01-01")]: { ...audience, sharedCalendar: true },
				}),
			{ timeout: 30_000, interval: 200 },
		);

	await readBy(a!.url, ["board", "staff"]);
	await settled({ groups: ["board", "staff"] });

	// Both instances change the lists at once: the event ends with the readers that were stored last.
	await Promise.all([readBy(a!.url, ["staff"]), readBy(b!.url, ["guests"])]);
	// raw-sql: the type's stored access lists, which the event must match.
	const stored = await database.sql`
		SELECT group_name FROM meeting_type_access WHERE type_id = ${ownId} ORDER BY group_name`;
	await settled({ groups: stored.map((row) => row.group_name as string) });

	// Without a list, everyone who is signed in reads the type.
	await readBy(b!.url, []);
	await settled({ everyone: true });
});

it("names the calendar events of coming protocols after the type, renamed on two instances at once", async () => {
	for (const { url } of [a!, b!]) await activate(url, "builtin:calendar");
	// raw-sql: a type of its own with two coming protocols, one of them planned by a meeting with a title, and one
	// that is over; no hook has seen them.
	const [own] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Old name', 'RN') RETURNING id`;
	const ownId = own!.id as string;
	await announceMeetingType([a!, b!], ownId);
	const added = await database.sql`
		INSERT INTO protocol (slug, type_id, status, starts_at_local)
		VALUES ('rn-2999-01-01', ${ownId}, 'planned', '2999-01-01 19:00:00'),
			('rn-2999-02-01', ${ownId}, 'planned', '2999-02-01 19:00:00'),
			('rn-2000-01-01', ${ownId}, 'planned', '2000-01-01 19:00:00')
		RETURNING id, slug`;
	const idOf = (slug: string) =>
		added.find((row) => row.slug === slug)!.id as string;
	await database.sql`
		INSERT INTO plugin_builtin_meetings.meeting (id, source_protocol_id, type_id, planned_protocol_id, date, title)
		VALUES ('N-9001', ${protocolId}, ${ownId}, ${idOf("rn-2999-02-01")}, '2999-02-01T19:00:00', 'Budget talk')`;
	const rename = async (url: string, name: string) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({ op: "rename", type: ownId, name })}`,
		);
		expect(response.status).toBe(200);
	};
	/** The titles of the events of the type's protocols, by the protocol's slug. */
	const titles = async () => {
		const rows = await database.sql`
			SELECT source_key, payload FROM plugin_builtin_calendar.source_event
			WHERE source_key IN ${database.sql(added.map((row) => `builtin:meetings/meeting:${row.id as string}`))}`;
		return Object.fromEntries(
			rows.map((row) => [
				added.find((one) =>
					(row.source_key as string).endsWith(one.id as string),
				)!.slug as string,
				(row.payload as { title: string }).title,
			]),
		);
	};
	const settled = (name: string) =>
		vi.waitFor(
			async () =>
				expect(await titles()).toEqual({
					"rn-2999-01-01": name,
					"rn-2999-02-01": "Budget talk",
				}),
			{ timeout: 30_000, interval: 200 },
		);

	await rename(a!.url, "New name");
	await settled("New name");

	// Both instances rename the type at once: the event ends with the name that was stored last.
	await Promise.all([rename(a!.url, "Name A"), rename(b!.url, "Name B")]);
	const [stored] = await database.sql`
		SELECT name FROM meeting_type WHERE id = ${ownId}`;
	await settled(stored!.name as string);
});
