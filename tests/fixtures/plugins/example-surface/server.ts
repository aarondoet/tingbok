import { defineServer } from "@tingbok/plugin-sdk";
import { formatRule, parseRule } from "@tingbok/plugin-sdk/recurrence";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { declared } from "./actions.js";
import { NOTE_LANG, NOTE_TAKEN, type NoteViewData } from "./block.js";
import { m } from "./i18n.gen.js";
import type { SurfaceLintData } from "./lint.js";
import manifest, { greetingSettings } from "./manifest.js";
import type {} from "../../../../src/plugins/builtin/attendance/types.js";
import type {} from "../../../../src/plugins/builtin/calendar/types.js";
import type {} from "../../../../src/plugins/builtin/mail/types.js";
import type {} from "../../../../src/plugins/builtin/meetings/types.js";
import type {} from "../../../../src/plugins/builtin/motions/types.js";
import type {} from "../../../../src/plugins/builtin/people/types.js";
import type {} from "../../../../src/plugins/builtin/printer/types.js";
import type {} from "../../../../src/plugins/builtin/retention/types.js";
import type {} from "../../../../src/plugins/builtin/search/types.js";
import type {} from "../../../../src/plugins/builtin/todos/types.js";

/** Minutes from another system; `key` is its name for the meeting. */
type Minutes = {
	key: string;
	typeId: string;
	date: Temporal.PlainDate;
	markdown: string;
};

/** The category of votes that need more than half of the votes and at least two of them. */
const TWO_AT_LEAST = "two-at-least";

/** What a todo cannot be made to wait for. */
const KEPT = "surface";

/** Stands for the signature another service puts on what it sends; a real one is keyed (HMAC). */
async function digestOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Buffer.from(digest).toString("hex");
}

export default defineServer({
	manifest,
	actions: declared,
	setup: ({
		actions,
		asSystem,
		attachments,
		db,
		hooks,
		languages,
		live,
		permissions,
		plugins,
		protocols,
		routes,
		rules,
		settings,
		storage,
		views,
	}) => {
		const saved = hooks.defineHook("saved", declared.save.input);
		hooks.before("auth.login", () => {});
		hooks.before("plugin.disable", () => {});
		hooks.collect("export.pdf.section", ({ locale }) => [
			{
				id: "example:surface/marker",
				title: m.title({}, { locale }),
				html: `<p>${m.marker({}, { locale })}</p>`,
			},
		]);
		hooks.collect("lint.occurrences", () => ({
			data: { renamed: { kim: "lee" } } satisfies SurfaceLintData,
		}));
		// Another plugin's points work like the app's: a reason refuses, nothing agrees.
		hooks.collect("builtin:todos/todo.before-change", ({ change }) =>
			change.waiting === KEPT ? { reason: m.kept } : undefined,
		);
		hooks.collect("builtin:todos/reminder.before-send", () => undefined);
		// A rule of its own for the votes of one category; the others stay with their categories.
		hooks.resolve("builtin:motions/motion.outcome", ({ category, tally }) => {
			if (category !== TWO_AT_LEAST || typeof tally?.for !== "number") {
				return undefined;
			}
			return tally.for >= 2 && tally.for > tally.against
				? { status: "accepted" }
				: { status: "declined", reason: "Two votes are needed." };
		});
		hooks.collect("builtin:motions/motion.before-decide", () => undefined);
		// Who may vote stays with the people directory.
		hooks.resolve("builtin:attendance/voter.eligible", () => undefined);
		hooks.after("builtin:attendance/attendance.changed", () => {});
		hooks.after("builtin:attendance/quorum.changed", () => {});
		hooks.after("builtin:attendance/expected.changed", () => {});
		// Minutes are approved without an objection, and what happens to a meeting is only watched.
		hooks.collect("builtin:meetings/protocol.before-approve", () => undefined);
		hooks.after("builtin:meetings/meeting.planned", () => {});
		hooks.after("builtin:meetings/meeting.moved", () => {});
		hooks.after("builtin:meetings/meeting.cancelled", () => {});
		// Old records may go; the plugin only hears what is held and purged.
		hooks.before("builtin:retention/record.before-purge", () => undefined);
		hooks.after("builtin:retention/records.purged", () => {});
		hooks.after("builtin:retention/hold.set", () => {});
		hooks.after("builtin:retention/hold.lifted", () => {});
		// Nobody is kept from being merged or forgotten.
		hooks.collect("builtin:people/person.before-merge", () => undefined);
		hooks.collect("builtin:people/person.before-forget", () => undefined);
		/** A field on people's cards; the people registry shows and edits it, this plugin keeps the values. */
		plugins.extend("builtin:people", (people) =>
			people.registerField({
				id: "nickname",
				label: m.nickname,
				type: "text",
				visible: "readers",
				read: async (personIds) => {
					const names = new Map<string, string>();
					for (const personId of personIds) {
						const kept = await storage.get(`nicknames/${personId}`);
						if (kept) names.set(personId, new TextDecoder().decode(kept));
					}
					return names;
				},
				write: async ({ personId, value }) => {
					const key = `nicknames/${personId}`;
					if (value === null) await storage.delete(key);
					else await storage.put(key, new TextEncoder().encode(value));
				},
			}),
		);
		/** Mail can go into the plugin's storage instead of to a server, and to whoever is on its list. */
		plugins.extend("builtin:mail", (mail) => {
			mail.registerTransport({
				id: "shelf",
				label: m.shelf,
				send: ({ deliveryId, ...sent }) =>
					storage.put(
						`mails/${deliveryId}`,
						new TextEncoder().encode(JSON.stringify(sent)),
					),
			});
			mail.registerRecipientType({
				id: "list",
				label: m.mailing_list,
				value: m.mailing_list_name,
				resolve: async ({ value }) => [{ address: `${value}@example.org` }],
			});
		});
		hooks.before("builtin:mail/mail.before-queue", () => undefined);
		/** A printer can be a shelf of the plugin's storage, named by its address. */
		plugins.extend("builtin:printer", (printer) =>
			printer.registerTransport({
				id: "shelf",
				label: m.shelf,
				address: m.shelf_name,
				send: async ({ jobId, address, document }) => {
					await storage.put(`prints/${address}/${jobId}.pdf`, document);
					return { state: "completed" };
				},
				test: async () => m.shelf_ready(),
			}),
		);
		/** A calendar can be a shelf too: one file for each event. It never reports a change. */
		plugins.extend("builtin:calendar", (calendar) => {
			calendar.registerSourceKind({
				id: "tea",
				label: m.title,
				defaultEnabled: true,
			});
			calendar.registerProvider({
				id: "shelf",
				label: m.shelf,
				fields: [{ id: "name", label: m.shelf_name }],
				calendars: async ({ values }) => [
					{ id: values["name"]!, name: values["name"]! },
				],
				changes: async () => ({ changed: [], removed: [] }),
				write: async (_account, { calendarId, uid, ics }) => {
					const id = `events/${calendarId}/${encodeURIComponent(uid)}.ics`;
					await storage.put(id, new TextEncoder().encode(ics));
					return { id };
				},
				remove: async (_account, { id }) => storage.delete(id),
			});
		});
		// Events are written as they are.
		hooks.before("builtin:calendar/event.before-write", () => undefined);
		hooks.after("builtin:calendar/attendee.replied", () => {});
		/** Plain text files are found by what they say. */
		plugins.extend("builtin:search", (search) =>
			search.registerExtractor({
				id: "text",
				mimeTypes: ["text/plain"],
				extract: ({ body }) => new Response(body).text(),
			}),
		);
		hooks.before("builtin:printer/job.before-queue", () => undefined);
		hooks.after("builtin:printer/job.queued", () => {});
		/** The greeting an administrator wrote for a language, or the first one of the instance's languages. */
		const greetingIn = async (locale: string) => {
			const { greetings } = v.parse(
				greetingSettings,
				await settings.global.get(),
			);
			return [locale, ...languages()]
				.map((language) => greetings[language])
				.find((text) => text !== undefined);
		};
		actions.define("previewGreeting", {
			...declared.previewGreeting,
			permission: "core:meeting-type.manage",
			meetingType: "typeId",
			handler: async ({ locale, config }) => {
				const text = await greetingIn(locale);
				return text === undefined
					? { notice: m.no_greeting() }
					: { title: m.greet(), text: `${text} ${String(config.to)}` };
			},
		});
		actions.define("save", {
			...declared.save,
			permission: "example:surface.use",
			handler: async ({ note }) => {
				await db.transaction((tx) => hooks.run(saved, { note }, { tx }));
				return { note };
			},
		});
		actions.define("waiting", {
			...declared.waiting,
			permission: "example:surface.use",
			handler: async () => ({
				messages: (await storage.list({ prefix: "inbox/" })).length,
			}),
		});
		live.define("inbox", {
			params: v.object({}),
			allow: () => permissions.allows({ permission: "example:surface.use" }),
		});
		routes.add({
			method: "POST",
			path: "/files/:protocol",
			permission: "core:attachment.upload",
			resource: ({ protocol }) => ({ protocolId: protocol! }),
			body: "form",
			maxBytes: 1_000_000,
			handler: async (form, { params }) => {
				const file = form.get("file");
				if (!(file instanceof File)) return new Response(null, { status: 400 });
				return attachments.add({
					protocolId: params.protocol!,
					name: file.name,
					access: "internal",
					mime: file.type,
					body: file.stream(),
					renameIfTaken: true,
				});
			},
		});
		routes.add({
			method: "GET",
			path: "/files/:protocol/:file",
			auth: "public",
			handler: async (_input, { params }) => {
				const file = await attachments.read(params.protocol!, params.file!);
				return new Response(file?.body, {
					status: file === undefined ? 404 : 200,
					headers: { "content-type": "application/octet-stream" },
				});
			},
		});
		routes.add({
			method: "POST",
			path: "/inbox",
			auth: "public",
			body: "raw",
			maxBytes: 100_000,
			handler: async (bytes, { headers, query }) => {
				const signed = headers.get("x-signature") ?? "";
				if (signed !== `sha256=${await digestOf(bytes)}`) {
					return new Response(null, { status: 401 });
				}
				await storage.put(`inbox/${query.get("id")}`, bytes);
				await db.transaction((tx) => live.notify(tx, "inbox", {}));
				return undefined;
			},
		});
		const titleOf = async (protocolId: string) =>
			(await protocols.get(protocolId))?.title;
		views.define<NoteViewData>(NOTE_LANG, {
			load: async ({ protocolId, blocks }) => {
				const title = await titleOf(protocolId);
				return blocks.map(() => (title === undefined ? {} : { title }));
			},
		});
		return {
			/** The title of a protocol, for whoever the calling code acts for. */
			titleOf,
			/** The title of any protocol: this export answers for what its callers do with it. */
			titleOfAny: (protocolId: string) => asSystem(() => titleOf(protocolId)),
			/** Adds an agenda item for whoever the calling code acts for: their rights decide. */
			addItem: (protocolId: string, title: string) =>
				protocols.edit({
					protocolId,
					change: (draft) => draft.addItem({ title }),
				}),
			/** Takes over the minutes of a meeting held elsewhere and publishes them, as the plugin itself. */
			record: ({ key, ...minutes }: Minutes) =>
				asSystem(async () => {
					const { protocolId, created } = await protocols.create({
						...minutes,
						originKey: `example:surface/${key}`,
					});
					if (created) {
						await attachments.add({
							protocolId,
							name: "minutes.md",
							access: "internal",
							mime: "text/markdown",
							body: new TextEncoder().encode(minutes.markdown),
						});
						await protocols.changeStatus({ protocolId, to: "in-progress" });
						await protocols.changeStatus({ protocolId, to: "draft" });
						await protocols.publish({ protocolId });
					}
					return protocolId;
				}),
			/** The messages that wait in the inbox, and the text of one. */
			inbox: () => storage.list({ prefix: "inbox/" }),
			messageOf: async (key: string) =>
				new Response((await storage.read(key))?.body).text(),
			/** Starts the rules that wait for a note with the word they name, once per note. */
			noteTaken: (protocolId: string, noteId: string, text: string) =>
				rules.fire({
					trigger: NOTE_TAKEN,
					protocolId,
					key: noteId,
					matches: ({ word }) => text.includes(String(word)),
				}),
			/** Writes a todo into a protocol for whoever the calling code acts for, and says when it is due. */
			follow: async (protocolId: string, text: string, due: string) => {
				const todos = plugins.get("builtin:todos");
				return (await todos?.create({ protocolId, text, due }))?.todoId;
			},
			/** Prints a document of its own for whoever the calling code acts for, and says where the job stands. */
			printCard: async (document: Uint8Array, name: string) => {
				const printer = plugins.get("builtin:printer");
				const jobId = await printer?.printPdf({ document, name });
				return jobId && (await printer!.jobStatus(jobId));
			},
			/** The next meeting of a type that the calling code's user may know of, and whether minutes are approved. */
			nextMeeting: async (typeId: string) =>
				(
					await plugins.get("builtin:meetings")?.upcoming({ typeId, limit: 1 })
				)?.at(0),
			minutesOf: async (protocolId: string) =>
				(await plugins.get("builtin:meetings")?.approvalOf(protocolId))?.state,
			/** Invites the people a type expects at its meetings to a cup of tea, and says who comes. */
			tea: (typeId: string, day: Temporal.PlainDate) =>
				asSystem(async () => {
					const calendar = plugins.get("builtin:calendar");
					const expected =
						(await plugins.get("builtin:attendance")?.expectedPeople(typeId)) ??
						[];
					const sourceKey = `example:surface/tea:${typeId}`;
					await calendar?.upsertEvent({
						sourceKey,
						title: "Tea",
						start: day,
						audience: {},
						attendees: expected.map(({ personId }) => ({ personId })),
					});
					const attendees = (await calendar?.attendeesOf(sourceKey)) ?? [];
					return attendees.filter(({ reply }) => reply === "accepted");
				}),
			/** Books a tea for each week in one calendar, for whoever the calling code acts for. */
			weeklyTea: async (calendarId: string, start: Temporal.PlainDateTime) =>
				plugins.get("builtin:calendar")?.createEvent({
					calendarId,
					title: "Tea",
					start,
					recurrence: {
						rule: formatRule({
							...parseRule("FREQ=WEEKLY"),
							until: start.toPlainDate().add({ months: 6 }),
						}),
					},
				}),
			/** Leaves out the next tea, and moves all later ones by an hour. */
			laterTea: async (sourceKey: string) => {
				const calendar = plugins.get("builtin:calendar");
				const dates = await calendar?.listDates(sourceKey, { limit: 2 });
				const [next, after] = dates ?? [];
				if (next?.at === undefined || after?.at === undefined) return undefined;
				await calendar!.cancelEvent({ sourceKey, scope: "this", at: next.at });
				const changed = await calendar!.changeEvent(
					{ sourceKey, scope: "following", at: after.at },
					{
						start: (after.event.start as Temporal.PlainDateTime).add({
							hours: 1,
						}),
					},
				);
				return calendar!.getEvent(changed.sourceKey);
			},
			/** How many members said that they will not come to a meeting. */
			absentFrom: async (protocolId: string) =>
				(await plugins.get("builtin:meetings")?.repliesOf(protocolId))?.filter(
					({ reply }) => reply === "declined",
				).length,
			/** How many things the calling code's user finds with some words. */
			countOf: async (text: string) =>
				(await plugins.get("builtin:search")?.query({ text }))?.total,
			/** Keeps a protocol from being deleted while the plugin needs it, and lets it go again. */
			keep: (protocolId: string) =>
				asSystem(async () => {
					const retention = plugins.get("builtin:retention");
					await retention?.holdSet({ protocolId, reason: "Shown elsewhere." });
					return retention?.isHeld(protocolId);
				}),
			letGo: (protocolId: string) =>
				asSystem(async () =>
					plugins.get("builtin:retention")?.holdLift(protocolId),
				),
			/** Marks a todo as done, outside of its protocol. */
			finish: async (todoId: string) =>
				plugins.get("builtin:todos")?.setStatus(todoId, "resolved"),
			/** Accepts the motions of a protocol that nobody decided, for whoever the calling code acts for. */
			acceptOpen: async (protocolId: string) => {
				const motions = plugins.get("builtin:motions");
				const open = await motions?.list({ protocolId, status: ["undecided"] });
				for (const { id: motionId } of open ?? []) {
					await motions!.setStatus({
						protocolId,
						motionId,
						status: "accepted",
						rationale: "Nobody objected.",
					});
				}
			},
			/** Takes recorded minutes off the public page. */
			withdraw: (protocolId: string) =>
				asSystem(() => protocols.unpublish(protocolId)),
		};
	},
});
