/*
 * The demo data of `npm run seed` and of the README screenshots (`npm run screenshots`): three
 * meeting types of invented bodies and protocols of them around today, in every state that exists
 * (planned, in progress, draft). Names, places and topics are generated from the run seed, so the same
 * seed gives the same data; none of it is real. Idempotent: a type that exists (by short name) is left
 * alone together with its protocols.
 */
import { freeSlug, frontMatterOf, slugBase } from "#lib/protocols/new.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { seedDocument } from "../../collab/store.ts";
import { meetingType, meetingTypeAccess, protocol } from "../schema/index.ts";
import type { Random } from "./random.ts";
import { defineSeed } from "./seed.ts";

type Access = Record<"public" | "internal" | "editorial" | "manage", string[]>;

type DemoType = {
	name: string;
	shortName: string;
	startTime: string;
	duration: string;
	rrule: string;
	anonymousRead: boolean;
	access: Access;
	places: string[];
	/** The agenda items of every meeting before and after its own. */
	agendaStart: { title: string }[];
	agendaEnd: { title: string }[];
	topics: { title: string; text: string }[];
	people: string[];
};

const TYPES: DemoType[] = [
	{
		name: "Sports club board",
		shortName: "Board",
		startTime: "19:00",
		duration: "PT1H30M",
		rrule: "FREQ=MONTHLY;BYDAY=1TU",
		anonymousRead: true,
		access: {
			public: [],
			internal: ["board-member", "chair", "recorder"],
			editorial: ["chair", "recorder"],
			manage: ["chair"],
		},
		places: ["Clubhouse", "Meeting room 2", "Video call"],
		agendaStart: [{ title: "Welcome and approval of the minutes" }],
		agendaEnd: [{ title: "Any other business" }],
		topics: [
			{
				title: "Youth training",
				text: "Greta reported strong attendance in the under-12 group. Two new coaches are needed from September.",
			},
			{
				title: "Membership",
				text: "Membership is at 186, up from 171 last year. The board thanked the recruitment team.",
			},
			{
				title: "Pitch maintenance",
				text: "The board prefers to try the volunteer rota first. Hanno will check the cost of a mower.",
			},
			{
				title: "Summer tournament",
				text: "The tournament takes place on the second weekend of June. Helpers are still needed for the kiosk.",
			},
		],
		people: ["felix", "greta", "hanno", "ines"],
	},
	{
		name: "Student council",
		shortName: "SC",
		startTime: "18:15",
		duration: "PT2H",
		rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=WE",
		anonymousRead: false,
		access: {
			public: [],
			internal: ["chair", "recorder", "member"],
			editorial: ["chair", "recorder"],
			manage: ["chair"],
		},
		places: ["Student centre, room 14", "Common room", "Video call"],
		agendaStart: [{ title: "Reports" }],
		agendaEnd: [{ title: "Next meeting" }],
		topics: [
			{
				title: "Orientation week",
				text: "The programme for the first week is almost complete. The tour guides still need training.",
			},
			{
				title: "Study spaces",
				text: "The library will keep two rooms open until midnight during the exam period.",
			},
			{
				title: "Budget",
				text: "The treasurer presented the budget for the winter term. It was accepted without changes.",
			},
		],
		people: ["jonas", "karin", "lea", "marek"],
	},
	{
		name: "Editorial team",
		shortName: "Edit",
		startTime: "10:00",
		duration: "PT1H",
		rrule: "FREQ=WEEKLY;BYDAY=MO",
		anonymousRead: false,
		access: {
			public: [],
			internal: ["member"],
			editorial: ["recorder", "chair"],
			manage: ["chair"],
		},
		places: ["Newsroom", "Video call"],
		agendaStart: [{ title: "Review of the last issue" }],
		agendaEnd: [],
		topics: [
			{
				title: "Next issue",
				text: "The cover story is the new library. Nora will interview the head librarian this week.",
			},
			{
				title: "Website",
				text: "The redesign goes live after the next issue. Oskar collects feedback from the readers.",
			},
		],
		people: ["nora", "oskar", "paula", "quentin"],
	},
];

/** Running numbers for the todos and motions of a run, so no two share an ID. */
type Ids = { todo: () => number; motion: () => number };

const pick = <T>(random: Random, items: readonly T[]): T =>
	items[Math.floor(random() * items.length)]!;

/** The body of a protocol: a few topics, a motion and todos for a meeting that has been held. */
function body(
	type: DemoType,
	random: Random,
	date: Temporal.PlainDate,
	ids: Ids,
) {
	const topics = type.topics.slice(0, 2 + Math.floor(random() * 2));
	const [first, second] = [
		pick(random, type.people),
		pick(random, type.people),
	];
	const lines = [
		"",
		...topics.flatMap((topic, index) => [
			`## ${topic.title}`,
			"",
			topic.text,
			"",
			...(index === 0
				? [
						"```motion",
						"---",
						`id: M-${ids.motion()}`,
						"status: accepted",
						"votes: 5/1/0",
						"---",
						`We follow the proposal on ${topic.title.toLowerCase()}.`,
						"```",
						"",
					]
				: []),
		]),
		`- [ ] Send the summary to everyone {#T-${ids.todo()} due=${date.add({ days: 14 }).toString()} assignees=${first}}`,
		`- [x] Book the room for the next meeting {#T-${ids.todo()} assignees=${second}}`,
		"",
	];
	return lines.join("\n");
}

/** A protocol's text: the front matter of its type's defaults plus the demo fields, the agenda and, once held, its body. */
function textOf(
	type: DemoType,
	random: Random,
	date: Temporal.PlainDate,
	held: boolean,
	ids: Ids,
): string {
	const frontMatter = frontMatterOf(date, {
		defaultStartTime: Temporal.PlainTime.from(type.startTime),
		defaultDuration: Temporal.Duration.from(type.duration),
	}).replace(/\n---$/, "");
	const attendees = type.people.slice(0, held ? type.people.length : 2);
	const fields = [
		`title: ${type.name}`,
		`location: ${pick(random, type.places)}`,
		`chair: "@${type.people[0]}"`,
		`attendees: [${attendees.join(", ")}]`,
	];
	const agenda = (items: { title: string }[]) =>
		items.flatMap((item) => [`## ${item.title}`, ""]);
	return `${[
		frontMatter,
		...fields,
		"---",
		"",
		...agenda(type.agendaStart),
	].join(
		"\n",
	)}${held ? body(type, random, date, ids) : ""}\n${agenda(type.agendaEnd).join("\n")}`.replace(
		/\n+$/,
		"\n",
	);
}

/** Days from today and the status of each demo protocol of a type, oldest first. */
const SCHEDULE = [
	{ days: -42, status: "draft" },
	{ days: -28, status: "draft" },
	{ days: -14, status: "draft" },
	{ days: 0, status: "in-progress" },
	{ days: 14, status: "planned" },
	{ days: 28, status: "planned" },
] as const;

export const demoSeed = defineSeed({
	name: "demo",
	run: async ({ tx, random, now }) => {
		let todo = 100;
		let motion = 10;
		const ids: Ids = { todo: () => todo++, motion: () => motion++ };
		const today = now().toZonedDateTimeISO("UTC").toPlainDate();
		for (const type of TYPES) {
			const existing = await tx.query.meetingType.findFirst({
				columns: { id: true },
				// Short names are unique ignoring case, and have no wildcard characters.
				where: { shortName: { ilike: type.shortName } },
			});
			if (existing) continue;
			const dtstart = today.subtract({ days: 60 }).toString();
			const [row] = await tx
				.insert(meetingType)
				.values({
					name: type.name,
					shortName: type.shortName,
					anonymousRead: type.anonymousRead,
					recurrence: {
						rrule: type.rrule,
						dtstart: `${dtstart}T${type.startTime}`,
					},
					defaultStartTime: Temporal.PlainTime.from(type.startTime),
					defaultDuration: Temporal.Duration.from(type.duration),
					agendaStart: type.agendaStart,
					agendaEnd: type.agendaEnd,
					fields: [
						{
							key: "location",
							kind: "text",
							required: false,
							label: { en: "Location", de: "Ort" },
						},
						{
							key: "author",
							kind: "person",
							required: true,
							label: { en: "Author", de: "Autor" },
						},
					],
				})
				.returning({ id: meetingType.id });
			const typeId = row!.id;
			await tx.insert(meetingTypeAccess).values(
				(Object.keys(type.access) as (keyof Access)[]).flatMap((level) =>
					type.access[level].map((groupName) => ({
						typeId,
						level,
						groupName,
					})),
				),
			);
			const taken = new Set<string>();
			for (const { days, status } of SCHEDULE) {
				const date = today.add({ days });
				const slug = freeSlug(slugBase(type.shortName, date), taken);
				taken.add(slug);
				const held = status !== "planned";
				const start = held
					? date.toPlainDateTime(Temporal.PlainTime.from(type.startTime))
					: null;
				const [created] = await tx
					.insert(protocol)
					.values({
						slug,
						typeId,
						status,
						startsAtLocal: start,
						endsAtLocal:
							start?.add(Temporal.Duration.from(type.duration)) ?? null,
						draftedAt: status === "draft" ? now() : null,
					})
					.returning({ id: protocol.id });
				await seedDocument(
					tx,
					created!.id,
					textOf(type, random, date, held, ids),
				);
			}
		}
	},
});
