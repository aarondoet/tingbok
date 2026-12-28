import {
	ActionAbort,
	defineServer,
	forActor,
	exportsFor,
	matchPerson,
	type MotionLintData,
	type MotionPersonLint,
	requireSystem,
	type ViewRequest,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import {
	declared,
	type MotionDto,
	type PlaceDto,
	type MotionViewData,
	type OutsideDto,
	type ProposerDto,
	status,
} from "./actions.ts";
import {
	DECISION_ALIAS,
	MOTION_ID,
	MOTION_LANG,
	type MotionStatus,
	RATIONALE_MAX,
	votesSchema,
} from "./block.ts";
import {
	type Category,
	categorySchema,
	effectiveCategory,
	isWeighted,
	populationsOf,
} from "./category.ts";
import { registerDatasets } from "./datasets.ts";
import { createJudge, decidedData, type DecisionWay } from "./judge.ts";
import { m } from "./i18n.gen.js";
import { motion as motionTable } from "./schema.ts";
import manifest, { globalSettings, typeSettings } from "./manifest.ts";
import {
	fieldValues,
	isMotionLang,
	issuedOnly,
	motionBlocksOf,
	type MotionValues,
	motionsOf,
	occurrencesOf,
	stateOf,
	type VoteAt,
	voteAtOf,
} from "./model.ts";
import {
	type AttendanceAt,
	namedCategory,
	type ProposalFacts,
	proposalOf,
	type Judged,
} from "./proposal.ts";
import { outcomeOf } from "./outcome.ts";
import {
	loadMotionRows,
	MOTION_KIND,
	motionEntry,
	motionKind,
	motionSource,
} from "./search.ts";
import {
	applyTypeDefault,
	type Changes,
	createOutside,
	issueId,
	issuedIds,
	knownIds,
	load,
	type Projection,
	reconcile,
	recordOutside,
	removeOutside,
	removeProtocol,
	type Stored,
	updateProtocol,
} from "./service.ts";
import { sheetHead, sheetPage } from "./sheet.ts";
import { decisionOf, motionsOfType } from "./decision.ts";
import type {
	DecisionDenial,
	MotionInfo,
	MotionInText,
	MotionQuery,
	MotionsExports,
} from "./types.ts";
import {
	comparePlaces,
	inExportsOf,
	type MotionView,
	type Place,
	type Rights,
	type StoredOccurrence,
	viewOf,
} from "./view.ts";

/** Signed-in users see the motions of what they may read. */
/** The motions one full search sync writes per step. */
const SEARCH_BATCH = 200;

const PERMISSION_READ = "builtin:motions.read";
/** Recording a vote writes into the protocol. */
const PERMISSION_EDIT = "core:protocol.edit";
const PERMISSION_TYPE = "core:meeting-type.manage";
const PERMISSION_ADMIN = "core:plugin.manage";

/** What another plugin passes to create a motion outside of a protocol; an invalid value is its mistake. */
const outsideInput = v.object({
	key: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
	typeId: v.pipe(v.string(), v.minLength(1)),
	status,
	body: v.pipe(v.string(), v.trim(), v.minLength(1)),
	votes: v.optional(votesSchema),
	rationale: v.optional(v.pipe(v.string(), v.maxLength(RATIONALE_MAX))),
	category: v.optional(v.string()),
	proposers: v.optional(v.array(v.string())),
	tags: v.optional(v.array(v.string())),
});

/** The kind of a stored decision sheet, before the motion's ID. */
const SHEET_KIND = "builtin:motions/decision:";

/** A person of the registry with what the plugin asks about them. */
type Person = MotionPersonLint & { personId: string; forgotten: boolean };

type Dated = { id: string; createdOn: string };
/** The order of lists: the newest first, then by number. */
const newestFirst = (a: Dated, b: Dated) =>
	b.createdOn.localeCompare(a.createdOn) ||
	b.id.localeCompare(a.id, "en", { numeric: true });

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		registerDatasets(ctx.datasets, {
			personOf: async (handle) => {
				const found = await ctx.plugins
					.get("builtin:people")
					?.resolveHandle(handle.replace(/^@/, ""));
				return found?.type === "person" ? found.personId : undefined;
			},
			timeZone: () => ctx.time.getTimezone(),
			remove: (db, motionIds) =>
				removeOutside({ ...projection(), db }, motionIds),
			seenBy: async (db, motionId) => {
				const [seen] = await visible(db, [motionId]);
				return seen === undefined
					? undefined
					: {
							state: seen.view.state,
							partly:
								seen.view.occurrences.length < seen.stored.occurrences.length,
						};
			},
		});
		const people = () => ctx.plugins.get("builtin:people");
		const attendance = () => ctx.plugins.get("builtin:attendance");
		const printer = () => ctx.plugins.get("builtin:printer");

		const global = async () =>
			v.parse(globalSettings, await ctx.settings.global.get());
		const settingsOf = async (typeId: string) =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get());

		/** The registry, archived people included, since a written name still means them. */
		const registry = async (): Promise<Person[] | undefined> => {
			const found = people();
			if (found === undefined) return undefined;
			const listed = await found.listPeople({ includeArchived: true });
			return listed.map((entry) => ({
				personId: entry.personId,
				...(entry.handle === undefined ? {} : { handle: entry.handle }),
				name: entry.displayName,
				kind: entry.kind,
				archived: entry.archived,
				forgotten: entry.forgotten,
			}));
		};

		const proposersOf = (
			written: readonly string[],
			everyone: readonly Person[] | undefined,
		): ProposerDto[] =>
			written.map((name) => {
				const person = everyone && matchPerson(everyone, name);
				if (person === undefined) return { written: name };
				const { personId, kind, archived, forgotten } = person;
				return {
					written: name,
					person: {
						personId,
						name: person.name,
						kind,
						archived: archived === true,
						forgotten,
					},
				};
			});

		/** The head counts of a protocol's current text (the whole meeting's); what nobody recorded is left out. */
		const headCounts = async (protocolId: string) => {
			const [meeting] =
				(await attendance()?.electorateNow(protocolId, [{}])) ?? [];
			if (meeting === undefined) return {};
			const { recorded, count, all } = meeting;
			return {
				...(recorded ? { present: count.members } : {}),
				...(all === undefined ? {} : { members: all.members }),
			};
		};

		/**
		 * The attendance of a protocol's current text for each of the given votes: the head counts with proxies and
		 * weights, the type's quorum and the voters by name. What nobody recorded is left out; without the attendance
		 * plugin only the kinds of the people are known.
		 */
		const attendanceFor = async (
			protocolId: string,
			typeId: string,
			everyone: readonly Person[] | undefined,
			votes: readonly VoteAt[],
		): Promise<ProposalFacts["at"]> => {
			const personOf = (name: string) =>
				everyone && matchPerson(everyone, name);
			/** Who does not vote: the guests, unless a plugin decided otherwise about somebody. */
			const guestsBut =
				(rights?: ReadonlyMap<string, boolean>) => (name: string) => {
					const person = personOf(name);
					if (person === undefined) return false;
					const right = rights?.get(person.personId);
					return right === undefined ? person.kind === "guest" : !right;
				};
			const found = attendance();
			if (found === undefined) {
				return () => ({ population: {}, isGuest: guestsBut() });
			}
			const keyOf = ({ time, motionId }: VoteAt) => `${motionId}@${time}`;
			const asked = [
				...new Map(votes.map((vote) => [keyOf(vote), vote])).values(),
			];
			const [reached, quorum] = await Promise.all([
				found.electorateNow(protocolId, asked),
				found.quorumOf(typeId),
			]);
			const byVote = new Map(
				reached.map(({ recorded, count, voters, all, decided }, index) => {
					const byPerson = new Map(
						voters.map((voter) => [voter.person.personId, voter]),
					);
					const rights = new Map(
						decided.map((entry) => [entry.person.personId, entry.eligible]),
					);
					const at: AttendanceAt = {
						population: {
							...(recorded
								? { present: count.members, presentWeight: count.weight }
								: {}),
							...(all === undefined
								? {}
								: { members: all.members, membersWeight: all.weight }),
							meetingQuorum: quorum ?? null,
						},
						isGuest: guestsBut(rights),
						...(recorded
							? {
									voterOf: (name: string) =>
										byPerson.get(personOf(name)?.personId ?? ""),
								}
							: {}),
					};
					return [keyOf(asked[index]!), at] as const;
				}),
			);
			// Whoever judges a vote named it in `votes`.
			return (vote) => byVote.get(keyOf(vote))!;
		};

		/** What judges the motions of one protocol, for the given votes. */
		const factsFor = async (
			protocolId: string,
			typeId: string,
			everyone: readonly Person[] | undefined,
			votes: readonly VoteAt[],
		): Promise<ProposalFacts> => {
			const [{ categories }, type, at] = await Promise.all([
				global(),
				settingsOf(typeId),
				attendanceFor(protocolId, typeId, everyone, votes),
			]);
			return { categories, type, at };
		};

		const judge = createJudge(ctx);
		/** The account the code acts for, for the plugins asked about a decision. */
		const byUser = (): { userId?: string } => {
			const actor = ctx.actor();
			return actor.kind === "user" ? { userId: actor.id! } : {};
		};
		/** Refuses a decision that another plugin objects to. */
		const requireDecidable = async (
			protocolId: string,
			motionId: string,
			status: MotionStatus,
			by: DecisionWay,
		) => {
			const summary = await ctx.protocols.get(protocolId);
			const denial = await judge.refusalOf({
				protocolId,
				typeId: summary?.typeId ?? "",
				motionId,
				status,
				by,
				...byUser(),
			});
			if (denial !== undefined) throw new ActionAbort(denial.reason);
		};

		// -- The projection -------------------------------------------------------------------------

		const decidedEvent = ctx.events.define(
			"motion.decided",
			v.object({ motionId: v.string(), status }),
		);
		const deletedEvent = ctx.events.define(
			"motion.deleted",
			v.object({ motionId: v.string() }),
		);
		const changedEvent = ctx.events.define(
			"motion.changed",
			v.object({ motionIds: v.array(v.string()) }),
		);
		const emit = async (tx: typeof ctx.db, changes: Changes) => {
			for (const decided of changes.decided) {
				await decidedEvent.emit(tx, decided);
			}
			for (const id of changes.deleted) {
				await deletedEvent.emit(tx, { motionId: id });
			}
			await changedEvent.emit(tx, { motionIds: changes.changed });
		};
		const projection = (): Projection => ({
			db: ctx.db,
			defaultCategoryOf: async (typeId) =>
				(await settingsOf(typeId)).defaultCategory,
			emit,
		});

		// The identity of a `motion` block is the next value of the plugin's sequence, `M-<n>`.
		ctx.identity.assign(async (request) =>
			request.namespace === "M"
				? issueId(ctx.db, request.protocolId)
				: undefined,
		);

		ctx.hooks.after("protocol.compiled", async ({ protocolId }) => {
			const summary = await ctx.protocols.get(protocolId);
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "internal",
			});
			const agenda = await ctx.protocols.readAgenda(protocolId);
			// One of them missing means the protocol is gone.
			if (!summary || !tree || !agenda) {
				await removeProtocol(projection(), protocolId);
				return;
			}
			await reconcile(projection(), {
				protocol: {
					protocolId,
					typeId: summary.typeId,
					startsAt: summary.date.toString(),
					draft: summary.status !== "published",
				},
				motions: issuedOnly(motionsOf(tree), await issuedIds(ctx.db)),
				agenda,
			});
		});
		ctx.hooks.after("protocol.publish", async ({ protocolId }) => {
			await updateProtocol(projection(), protocolId, { draft: false });
		});
		ctx.hooks.after("protocol.unpublish", async ({ protocolId }) => {
			await updateProtocol(projection(), protocolId, { draft: true });
		});
		ctx.hooks.after("protocol.update-meta", async ({ protocolId }) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return;
			await updateProtocol(projection(), protocolId, {
				startsAt: summary.date.toString(),
				typeId: summary.typeId,
			});
		});
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await removeProtocol(projection(), protocolId);
		});
		// A type's default category is part of its motions' stored state.
		ctx.hooks.after("settings.changed", async (change) => {
			if (change.pluginId !== ctx.id || change.scope !== "meetingType") return;
			await applyTypeDefault(projection(), change.scopeId!);
		});

		// -- The search index -----------------------------------------------------------------------

		/** The search plugin's push API, when it is enabled. Its kind is registered on every lookup (idempotent). */
		async function searchIndex() {
			const index = ctx.plugins.get("builtin:search");
			if (!index) return undefined;
			await index.registerSourceKind(motionKind);
			return index;
		}

		/** Writes the public entries of the given motions; a motion without a public place loses its entry. */
		const pushMotions = async (
			motionIds: readonly string[],
			syncRun?: string,
		) => {
			const index = await searchIndex();
			if (!index) return;
			const { motions, places, latest, outside } = await loadMotionRows(
				ctx.db,
				motionIds,
			);
			const plainText = (markdown: string) =>
				ctx.text.toPlainText(markdown).body;
			for (const id of motionIds) {
				const row = motions.get(id);
				const entry = row
					? motionEntry(
							row,
							places.get(id)!,
							latest.get(id),
							plainText,
							outside.get(id),
						)
					: undefined;
				if (entry) {
					await index.upsertEntry(entry, { syncRun: syncRun ?? "" });
					// Publishing the record of a decision outside of a protocol changes who finds it.
					if (outside.has(id)) {
						await index.removeEntry(
							entry.sourceKey,
							entry.access === "public" ? "internal" : "public",
						);
					}
				} else {
					await index.removeEntry(motionSource(id));
				}
			}
		};

		/** Writes every motion and removes the entries that this run did not write: the full sync. */
		ctx.jobs.define("sync-search", async () => {
			const index = await searchIndex();
			if (!index) return;
			const run = await index.beginSync(MOTION_KIND);
			const ids = (
				await ctx.db.select({ id: motionTable.id }).from(motionTable)
			).map((row) => row.id);
			for (let start = 0; start < ids.length; start += SEARCH_BATCH) {
				await pushMotions(ids.slice(start, start + SEARCH_BATCH), run);
			}
			await index.endSync(MOTION_KIND, run);
		});
		const queueSync = () =>
			ctx.jobs.enqueue("sync-search", {}, { key: "sync-search" });

		ctx.hooks.after("builtin:motions/motion.changed", ({ motionIds }) =>
			pushMotions(motionIds),
		);
		ctx.hooks.after("builtin:motions/motion.deleted", async ({ motionId }) => {
			await (await searchIndex())?.removeEntry(motionSource(motionId));
		});
		ctx.hooks.after("builtin:search/rebuild", queueSync);
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId === ctx.id || pluginId === "builtin:search") {
				await queueSync();
			}
		});

		// -- What a reader sees ---------------------------------------------------------------------

		const rightsFor = async (
			entries: readonly Stored[],
		): Promise<(place: Place) => Rights> => {
			const outside = entries.flatMap((entry) =>
				entry.occurrences.filter((found) => found.protocolId === null),
			);
			const protocolIds = entries.flatMap((entry) =>
				entry.appearances.map((found) => found.protocolId),
			);
			const rights = new Map<string, Rights>();
			for (const protocolId of new Set([
				...protocolIds,
				...outside.flatMap((found) => found.recordedIn ?? []),
			])) {
				const read = await ctx.access.canRead(protocolId);
				rights.set(protocolId, {
					read,
					internal: read && (await ctx.access.canReadInternal(protocolId)),
				});
			}
			const internalTypes = new Set(
				outside.length === 0
					? []
					: (await ctx.types.readable()).map((type) => type.id),
			);
			// Asked only for the places given above.
			return (place) => {
				if (place.protocolId !== null) return rights.get(place.protocolId)!;
				// The decision of a type outside of its protocols is like an internal part of them, until the protocol
				// that records it is published: then whoever reads that one sees it too.
				const { typeId, recordedIn, access } = place as StoredOccurrence;
				const internal = internalTypes.has(typeId);
				const recorded = access === "public" && rights.get(recordedIn!)!.read;
				return { read: internal || recorded, internal };
			};
		};

		type Visible = {
			stored: Stored;
			view: MotionView<
				Stored["occurrences"][number],
				Stored["appearances"][number]
			>;
		};

		/** The motions whoever the code acts for may see, each with what they see of it. */
		const visible = async (
			db: typeof ctx.db,
			ids?: readonly string[],
		): Promise<Visible[]> => {
			const stored = [...(await load(db, ids)).values()];
			const rights = await rightsFor(stored);
			return stored.flatMap((entry) => {
				const view = viewOf(entry.occurrences, entry.appearances, rights);
				return view === undefined ? [] : [{ stored: entry, view }];
			});
		};

		/** The values a motion had before a protocol, as whoever the code acts for may read them. */
		const inheritedFor = async (
			protocolId: string,
			startsAt: string,
			db: typeof ctx.db = ctx.db,
		): Promise<Map<string, MotionValues>> => {
			const entries = await visible(db);
			return new Map(
				entries.flatMap(({ stored, view }) => {
					const earlier = view.occurrences.filter(
						(found) =>
							found.protocolId !== protocolId && found.startsAt < startsAt,
					);
					return earlier.length === 0
						? []
						: [
								[
									stored.motion.id,
									stateOf(earlier.map((found) => found.values)),
								] as const,
							];
				}),
			);
		};

		/** The decision outside of a protocol, when the reader sees one. */
		const decidedOutside = (view: Visible["view"]) =>
			view.occurrences.find((found) => found.protocolId === null);

		const presenter = async () => {
			const everyone = await registry();
			const { categories } = await global();
			const types = new Map<
				string,
				Promise<{ name: string; defaultCategory?: string | undefined }>
			>();
			const typeOf = (typeId: string) => {
				let found = types.get(typeId);
				if (found === undefined) {
					found = Promise.all([
						// The type that owns a motion can be another one than the reader's: its name is no secret.
						ctx.asSystem(() => ctx.protocols.getType(typeId)),
						settingsOf(typeId),
					]).then(([type, settings]) => ({
						name: type?.name ?? "",
						defaultCategory: settings.defaultCategory,
					}));
					types.set(typeId, found);
				}
				return found;
			};
			const motion = async ({ stored, view }: Visible): Promise<MotionDto> => {
				const latest = view.occurrences.at(-1)!;
				const { state } = view;
				const category = namedCategory(
					categories,
					state.category,
					latest.protocolId === null
						? undefined
						: (await typeOf(latest.typeId)).defaultCategory,
				);
				return {
					id: stored.motion.id,
					typeId: stored.motion.typeId,
					typeName: (await typeOf(stored.motion.typeId)).name,
					...(state.status === undefined ? {} : { status: state.status }),
					...(state.rationale === undefined
						? {}
						: { rationale: state.rationale }),
					...(state.votes === undefined ? {} : { votes: state.votes }),
					...(category === undefined ? {} : { category }),
					proposers: proposersOf(state.proposers, everyone),
					tags: state.tags,
					body: state.body,
					draft: stored.motion.draft,
					outside: decidedOutside(view) !== undefined,
					createdOn: view.occurrences[0]!.startsAt.slice(0, 10),
					appearances: new Set(view.places.map((entry) => entry.protocolId))
						.size,
				};
			};
			return { everyone, categories, typeOf, motion };
		};

		ctx.actions.define("list", {
			...declared.list,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const present = await presenter();
				const all = await Promise.all((await visible(db)).map(present.motion));
				const undecided = new Map<string, number>();
				for (const found of all) {
					undecided.set(
						found.typeId,
						(undecided.get(found.typeId) ?? 0) +
							(found.status === undefined ? 1 : 0),
					);
				}
				const wanted = input.proposer?.trim().toLowerCase().replace(/^@/, "");
				const matches = (found: MotionDto) =>
					(input.status === undefined ||
						(found.status ?? "undecided") === input.status) &&
					(!input.category || found.category?.key === input.category) &&
					(!input.typeId || found.typeId === input.typeId) &&
					(!wanted ||
						found.proposers.some((proposer) =>
							[proposer.written, proposer.person?.name ?? ""].some((name) =>
								name.toLowerCase().includes(wanted),
							),
						));
				const types = await Promise.all(
					[...undecided].map(async ([id, count]) => ({
						id,
						name: (await present.typeOf(id)).name,
						undecided: count,
					})),
				);
				return {
					people: present.everyone !== undefined,
					categories: present.categories.map(({ key, label }) => ({
						key,
						label,
					})),
					types: types.sort((a, b) => a.name.localeCompare(b.name)),
					// The newest first, then by number.
					motions: all.filter(matches).sort(newestFirst),
				};
			},
		});

		ctx.actions.define("get", {
			...declared.get,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const present = await presenter();
				const people = present.everyone !== undefined;
				const [entry] = await visible(db, [input.id]);
				if (entry === undefined) return { people, places: [] };
				const { storeDecisionSheets } = await global();
				const places: PlaceDto[] = [];
				for (const found of entry.view.places) {
					const summary = await ctx.protocols.get(found.protocolId);
					if (summary === undefined) continue;
					const index = entry.view.occurrences.findIndex(
						(other) =>
							other.protocolId === found.protocolId &&
							other.position === found.position,
					);
					// The motion as it stood there: what the reader sees up to that occurrence.
					const state =
						index === -1
							? undefined
							: stateOf(
									entry.view.occurrences
										.slice(0, index + 1)
										.map((other) => other.values),
								);
					places.push({
						protocolId: found.protocolId,
						slug: summary.slug,
						title: summary.title ?? summary.slug,
						typeName: (await present.typeOf(summary.typeId)).name,
						date: summary.date.toString().slice(0, 10),
						draft: found.draft,
						kind: found.kind as PlaceDto["kind"],
						internal: found.access === "internal",
						...(found.agendaTitle === null || found.agendaTitle === ""
							? {}
							: { agendaTitle: found.agendaTitle }),
						...(found.agendaAnchor === null
							? {}
							: { agendaAnchor: found.agendaAnchor }),
						...(state?.status === undefined ? {} : { status: state.status }),
						...(state?.votes === undefined ? {} : { votes: state.votes }),
						sheet:
							storeDecisionSheets &&
							!found.draft &&
							state?.status !== undefined,
					});
				}
				const decided = decidedOutside(entry.view);
				let outside: OutsideDto | undefined;
				if (decided !== undefined) {
					const { startsAt, recordedIn } = decided;
					const summary = recordedIn && (await ctx.protocols.get(recordedIn));
					outside = {
						date: startsAt.slice(0, 10),
						...(summary
							? {
									protocol: {
										slug: summary.slug,
										title: summary.title ?? summary.slug,
										date: summary.date.toString().slice(0, 10),
									},
								}
							: {}),
					};
				}
				return {
					people,
					motion: await present.motion(entry),
					places,
					...(outside === undefined ? {} : { outside }),
				};
			},
		});

		ctx.actions.define("card", {
			...declared.card,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const summary = await ctx.protocols.get(input.protocolId);
				const everyone = await registry();
				const own = fieldValues(input.attributes);
				const empty = {
					people: everyone !== undefined,
					printable: false,
					locked: true,
					proposers: [],
					majorityPlaceholder: false,
				};
				if (summary === undefined) return empty;
				const inherited = await inheritedFor(
					input.protocolId,
					summary.date.toString(),
					db,
				);
				const state = stateOf([
					inherited.get(String(input.attributes.id)) ?? {},
					own,
				]);
				const id = String(input.attributes.id);
				const vote = voteAtOf({ id, time: state.time });
				// Who came is internal; the card shows only what follows from it for this vote.
				const facts = await ctx.asSystem(() =>
					factsFor(input.protocolId, summary.typeId, everyone, [vote]),
				);
				const proposal = proposalOf(state, facts, vote.motionId);
				// Only what is still undecided is judged.
				const outcome =
					state.status === undefined
						? await judge.outcomeOf(
								{
									protocolId: input.protocolId,
									typeId: summary.typeId,
									...(vote.motionId === undefined
										? {}
										: { motionId: vote.motionId }),
								},
								state,
								proposal,
							)
						: proposal.outcome;
				const category = facts.categories.find(
					(entry) => entry.key === proposal.category?.key,
				);
				const directory = printer();
				const { proposerGroup } = await settingsOf(summary.typeId);
				return {
					...empty,
					printable: directory !== undefined && (await directory.canPrint()),
					locked:
						summary.status === "publishing" || summary.status === "published",
					...(state.status === undefined ? {} : { status: state.status }),
					...(state.rationale === undefined
						? {}
						: { rationale: state.rationale }),
					...(state.votes === undefined ? {} : { votes: state.votes }),
					...(proposal.category === undefined
						? {}
						: { category: proposal.category }),
					proposers: proposersOf(state.proposers, everyone),
					...(proposal.tally === undefined ? {} : { tally: proposal.tally }),
					...(proposal.weightedTally === undefined
						? {}
						: { weightedTally: proposal.weightedTally }),
					...(state.time === undefined ? {} : { time: state.time }),
					...(state.weightedVotes === undefined
						? {}
						: { weightedVotes: state.weightedVotes }),
					...(state.casting === undefined ? {} : { casting: state.casting }),
					...(category === undefined
						? {}
						: {
								weighted: isWeighted(category.rule),
								castingVote: category.rule.tie === "chair",
							}),
					...(outcome === undefined ? {} : { outcome }),
					majorityPlaceholder:
						category?.allowMajorityPlaceholder === true &&
						facts.type.allowMajorityPlaceholder,
					...(proposerGroup ? { proposerGroup } : {}),
				};
			},
		});

		// The motion where a protocol is read: what the text says, with what the earlier protocols the reader may
		// read gave it. No proposed outcome and no head counts: they follow from who came, which is internal.
		const loadView = async ({
			protocolId,
			blocks,
		}: ViewRequest): Promise<MotionViewData[]> => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return blocks.map(() => ({ proposers: [] }));
			const [inherited, everyone, { categories }, { defaultCategory }, linked] =
				await Promise.all([
					inheritedFor(protocolId, summary.date.toString()),
					registry(),
					global(),
					settingsOf(summary.typeId),
					ctx.permissions.allows({ permission: PERMISSION_READ }),
				]);
			return blocks.map(({ attributes }) => {
				const id = String(attributes.id);
				const state = stateOf([
					inherited.get(id) ?? {},
					fieldValues(attributes),
				]);
				const category = namedCategory(
					categories,
					state.category,
					defaultCategory,
				);
				return {
					...(MOTION_ID.test(id) ? { id, linked } : {}),
					...(state.status === undefined ? {} : { status: state.status }),
					...(state.rationale === undefined
						? {}
						: { rationale: state.rationale }),
					...(state.votes === undefined ? {} : { votes: state.votes }),
					...(state.weightedVotes === undefined
						? {}
						: { weightedVotes: state.weightedVotes }),
					...(category === undefined ? {} : { category }),
					proposers: proposersOf(state.proposers, everyone),
				};
			});
		};
		for (const lang of [MOTION_LANG, DECISION_ALIAS]) {
			ctx.views.define(lang, { load: loadView });
		}

		// -- Writing --------------------------------------------------------------------------------

		/** Changes the front matter of the block of one motion. */
		const editMotion = (
			protocolId: string,
			id: string,
			change: (
				data: Readonly<Record<string, unknown>>,
			) => Readonly<Record<string, unknown>>,
		) =>
			ctx.protocols.editBlocks({
				protocolId,
				lang: MOTION_LANG,
				change: ({ data }) =>
					data.id === id ? { data: change(data) } : undefined,
			});

		/** What a proposer picked or typed is written as. */
		const writtenName = async (value: string) => {
			const personId = /^person:(.+)$/.exec(value)?.[1];
			if (personId === undefined) return value;
			const person = await people()?.getPerson({ personId });
			if (person === undefined) throw new ActionAbort(m.error_person);
			return person.handle ?? person.displayName;
		};

		/** The wall-clock time (`HH:mm`) in the protocol's zone while it is the meeting's day; else nothing. */
		const currentTime = async (protocolId: string) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return undefined;
			const zone = await ctx.time.getTimezone({
				protocolId,
				typeId: summary.typeId,
			});
			const here = Temporal.Now.instant().toZonedDateTimeISO(zone);
			if (
				Temporal.PlainDate.compare(
					here.toPlainDate(),
					Temporal.PlainDate.from(summary.date),
				) !== 0
			) {
				return undefined;
			}
			return here.toPlainTime().toString({ smallestUnit: "minute" });
		};

		ctx.actions.define("record", {
			...declared.record,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => {
				if (input.status !== undefined && input.status !== "open") {
					await requireDecidable(
						input.protocolId,
						input.id,
						input.status,
						"user",
					);
				}
				const proposers =
					input.proposers === undefined
						? undefined
						: [...new Set(await Promise.all(input.proposers.map(writtenName)))];
				const now =
					input.votes !== undefined && input.time === undefined
						? await currentTime(input.protocolId)
						: undefined;
				const written = await editMotion(input.protocolId, input.id, (data) => {
					const next: Record<string, unknown> =
						input.status === undefined
							? { ...data }
							: decidedData(data, input.status, undefined);
					if (input.votes !== undefined) next.votes = input.votes;
					for (const key of [
						"weightedVotes",
						"time",
						"casting",
						"rationale",
					] as const) {
						if (key === "rationale" && input.status === "open") continue;
						const value = input[key];
						if (value === null) delete next[key];
						else if (value !== undefined) next[key] = value;
					}
					if (now !== undefined && next.time === undefined) next.time = now;
					if (proposers !== undefined) {
						if (proposers.length === 0) delete next.proposers;
						else next.proposers = proposers;
					}
					return next;
				});
				if (written.changed) {
					await ctx.audit.write(db, {
						action: "motion.recorded",
						subject: input.protocolId,
						data: { motion: input.id },
					});
				}
				return written;
			},
		});

		/** The motions of a protocol's text whose recorded vote was taken below their category's quorum. */
		const belowQuorumIn = async (
			protocolId: string,
			typeId: string,
			everyone: readonly Person[] | undefined,
			inherited: ReadonlyMap<string, MotionValues>,
			blocks: readonly Record<string, unknown>[],
		): Promise<string[]> => {
			const facts = await factsFor(
				protocolId,
				typeId,
				everyone,
				blocks.map(voteAtOf),
			);
			return blocks.flatMap((data) => {
				const own = fieldValues(data);
				if (typeof data.id !== "string" || own.votes === undefined) return [];
				const category = own.category ?? inherited.get(data.id)?.category;
				const { outcome } = proposalOf(
					{ ...own, ...(category ? { category } : {}) },
					facts,
					voteAtOf(data).motionId,
				);
				return outcome !== undefined &&
					(outcome.status === undefined
						? outcome.reason === "quorum"
						: outcome.belowQuorum === true)
					? [data.id]
					: [];
			});
		};

		/** The motions of a text whose status another plugin refuses, with its reason in the reader's language. */
		const refusedIn = async (
			protocolId: string,
			typeId: string,
			blocks: readonly Record<string, unknown>[],
		): Promise<Record<string, { status: string; reason: string }>> => {
			const refused: Record<string, { status: string; reason: string }> = {};
			for (const data of blocks) {
				const { status } = fieldValues(data);
				if (status === undefined || typeof data.id !== "string") continue;
				const denial = await judge.refusalOf({
					protocolId,
					typeId,
					motionId: data.id,
					status,
					by: "text",
				});
				if (denial !== undefined) {
					refused[data.id] = { status, reason: String(denial.reason({})) };
				}
			}
			return refused;
		};

		/**
		 * Writes the outcome into the motions of a protocol that have votes and no status of their own: those
		 * `wanted` picks, unless another plugin objects. A second run finds the status and writes nothing.
		 *
		 * The plugins are asked between reading the blocks and writing them, so a block that somebody changes
		 * meanwhile keeps what they wrote.
		 */
		const applyOutcomes = async (
			protocolId: string,
			by: DecisionWay,
			wanted: (
				id: unknown,
				category: Category | undefined,
				outcome: Judged,
			) => boolean,
		): Promise<{ changed: boolean; refusal?: DecisionDenial }> => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return { changed: false };
			const { typeId } = summary;
			const blocks: Readonly<Record<string, unknown>>[] = [];
			await ctx.protocols.editBlocks({
				protocolId,
				lang: MOTION_LANG,
				change: ({ data }) => {
					const { votes } = fieldValues(data);
					if (data.status === undefined && votes !== undefined) {
						blocks.push(data);
					}
					return undefined;
				},
			});
			if (blocks.length === 0) return { changed: false };
			// The outcome of a vote does not depend on what the one who applies it may read.
			const { facts, inherited } = await ctx.asSystem(async () => ({
				facts: await factsFor(
					protocolId,
					typeId,
					await registry(),
					blocks.map(voteAtOf),
				),
				inherited: await inheritedFor(protocolId, summary.date.toString()),
			}));
			const writes = new Map<string, Record<string, unknown>>();
			let refusal: DecisionDenial | undefined;
			for (const data of blocks) {
				const own = fieldValues(data);
				const category =
					own.category ?? inherited.get(String(data.id))?.category;
				const values = { ...own, ...(category ? { category } : {}) };
				const proposal = proposalOf(values, facts, voteAtOf(data).motionId);
				const subject = {
					protocolId,
					typeId,
					...(typeof data.id === "string" ? { motionId: data.id } : {}),
				};
				const outcome = await judge.outcomeOf(subject, values, proposal);
				const found = facts.categories.find(
					(entry) => entry.key === proposal.category?.key,
				);
				if (outcome?.status === undefined || !wanted(data.id, found, outcome)) {
					continue;
				}
				const { status } = outcome;
				const denial = await judge.refusalOf({
					...subject,
					status,
					by,
					...byUser(),
				});
				if (denial !== undefined) {
					refusal = denial;
					continue;
				}
				writes.set(
					JSON.stringify(data),
					decidedData(
						data,
						status,
						"custom" in outcome ? outcome.note : undefined,
					),
				);
			}
			const refused = refusal === undefined ? {} : { refusal };
			if (writes.size === 0) return { changed: false, ...refused };
			const written = await ctx.protocols.editBlocks({
				protocolId,
				lang: MOTION_LANG,
				change: ({ data }) => {
					const next = writes.get(JSON.stringify(data));
					return next === undefined ? undefined : { data: next };
				},
			});
			return { ...written, ...refused };
		};

		ctx.actions.define("apply", {
			...declared.apply,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => {
				const { changed, refusal } = await applyOutcomes(
					input.protocolId,
					"user",
					(id) => id === input.id,
				);
				if (refusal !== undefined) throw new ActionAbort(refusal.reason);
				if (changed) {
					await ctx.audit.write(db, {
						action: "motion.outcome-applied",
						subject: input.protocolId,
						data: { motion: input.id },
					});
				}
				return { changed };
			},
		});

		// A category that applies itself writes the outcome before the compile reads the text.
		ctx.hooks.before("protocol.before-compile", async ({ protocolId }) => {
			const { categories } = await global();
			if (!categories.some((category) => category.autoApply)) return;
			await applyOutcomes(
				protocolId,
				"automatic",
				// Below a presumed quorum the outcome is only proposed: someone decides by applying it.
				(_id, category, outcome) =>
					category?.autoApply === true && !("belowQuorum" in outcome),
			);
		});

		// -- Printing -------------------------------------------------------------------------------

		ctx.actions.define("printable", {
			...declared.printable,
			permission: PERMISSION_READ,
			handler: async () => ({
				printable: (await printer()?.canPrint()) ?? false,
			}),
		});

		ctx.actions.define("print", {
			...declared.print,
			permission: PERMISSION_READ,
			handler: async (input) => {
				const found = printer();
				if (found === undefined) return { queued: false };
				// The printer checks that the user may read the protocol and print there.
				await found.printDocument({
					source: { protocolId: input.protocolId, blockRef: input.id },
				});
				return { queued: true };
			},
		});

		// -- Lint and mentions ----------------------------------------------------------------------

		/**
		 * Every ID the plugin knows, and what the rules about motions read. Status and body come only from
		 * occurrences in protocols before the linted one, of types whose internal parts the reader may read.
		 */
		ctx.hooks.collect("lint.occurrences", async ({ protocolId, actor }) => {
			const forReader = forActor(ctx, actor);
			const readable = new Set(
				(await forReader(() => ctx.types.readable())).map((type) => type.id),
			);
			const summary = await ctx.protocols.get(protocolId);
			const startsAt = summary?.date.toString() ?? "";
			const entries = await forReader(() => visible(ctx.db));
			const occurrences = entries.flatMap(({ stored, view }) =>
				view.occurrences
					.filter(
						(found) =>
							found.protocolId !== protocolId &&
							found.startsAt < startsAt &&
							readable.has(found.typeId),
					)
					.map((found) => ({
						id: stored.motion.id,
						protocolId: found.protocolId ?? "",
						...(found.values.status === undefined
							? {}
							: { status: found.values.status }),
						...(found.values.body === undefined
							? {}
							: { body: found.values.body }),
					})),
			);
			const given = new Set(occurrences.map((entry) => entry.id));
			const others = (await knownIds(ctx.db))
				.filter((id) => !given.has(id))
				.map((id) => ({ id, protocolId: "" }));
			const all = { namespace: "M", occurrences: [...occurrences, ...others] };
			if (summary === undefined) return all;

			const { categories } = await global();
			const type = await settingsOf(summary.typeId);
			const population = await headCounts(protocolId);
			const everyone = await registry();
			const group = type.proposerGroup;
			const inGroup = new Set(
				group
					? ((await people()?.membersOf(group)) ?? []).map(
							(member) => member.personId,
						)
					: [],
			);
			const inherited = await forReader(() =>
				inheritedFor(protocolId, startsAt),
			);
			// The reader is told only about the motions of the text they may read.
			const tree = await ctx.protocols.readTree(protocolId, {
				version: (await forReader(() => ctx.access.canReadInternal(protocolId)))
					? "internal"
					: "public",
			});
			const blocks = tree === undefined ? [] : motionBlocksOf(tree);
			const belowQuorum = await belowQuorumIn(
				protocolId,
				summary.typeId,
				everyone,
				inherited,
				blocks,
			);
			const refused = await refusedIn(protocolId, summary.typeId, blocks);
			const motions: MotionLintData = {
				categories: categories.map((category) => ({
					key: category.key,
					majorityPlaceholder: category.allowMajorityPlaceholder === true,
					...populationsOf(category.rule),
					castingVote: category.rule.tie === "chair",
					weighted: isWeighted(category.rule),
				})),
				type: {
					...(type.defaultCategory
						? { defaultCategory: type.defaultCategory }
						: {}),
					majorityPlaceholder: type.allowMajorityPlaceholder,
					proposerGroup: !!group,
				},
				available: {
					present: population.present !== undefined,
					members: population.members !== undefined,
				},
				...(everyone === undefined
					? {}
					: {
							people: everyone.map((person) => ({
								...(person.handle === undefined
									? {}
									: { handle: person.handle }),
								name: person.name,
								kind: person.kind,
								archived: person.archived === true,
								inProposerGroup: inGroup.has(person.personId),
							})),
						}),
				inheritedCategories: Object.fromEntries(
					[...inherited].flatMap(([id, values]) =>
						values.category === undefined ? [] : [[id, values.category]],
					),
				),
				...(belowQuorum.length === 0 ? {} : { belowQuorum }),
				...(Object.keys(refused).length === 0 ? {} : { refused }),
			};
			return { ...all, data: motions };
		});

		// `proposers` is this plugin's field: its names are those of people, never of groups.
		ctx.hooks.collect("mention.resolve", async ({ name, field }) => {
			if (field !== "proposers") return undefined;
			const found = await people()?.resolveHandle(name);
			if (found?.type !== "person") return undefined;
			return {
				tier: "field" as const,
				kind: found.type,
				id: found.personId,
				label: found.displayName,
				pluginId: ctx.id,
			};
		});

		// -- Exports --------------------------------------------------------------------------------

		const sheetNames = (
			proposers: readonly string[],
			everyone: readonly Person[] | undefined,
		) =>
			proposersOf(proposers, everyone).map(
				(proposer) => proposer.person?.name ?? proposer.written,
			);

		/** The category a sheet names: its label, when the instance still has it. */
		const sheetCategory = async (
			typeId: string,
			explicit: string | undefined,
		) => {
			const { categories } = await global();
			const key = explicit ?? (await settingsOf(typeId)).defaultCategory;
			return categories.find((category) => category.key === key)?.label ?? key;
		};

		// The head of a motion in a PDF: what the protocol says, with what earlier ones gave it.
		ctx.hooks.wrap("export.pdf.block", async (next, payload) => {
			if (!isMotionLang(payload.block)) return next();
			const inner = (await next()) as unknown as string;
			const own = fieldValues(payload.attributes);
			const id = MOTION_ID.test(String(payload.attributes.id))
				? String(payload.attributes.id)
				: undefined;
			const summary = await ctx.protocols.get(payload.protocolId);
			// Only what every reader of the export may read: the protocols of the same meeting type.
			const earlier =
				id === undefined || summary === undefined
					? []
					: ((await load(ctx.db, [id])).get(id)?.occurrences ?? []).filter(
							(found) =>
								inExportsOf(payload.typeId, found) &&
								found.startsAt < summary.date.toString(),
						);
			const state = stateOf([
				...earlier.sort(comparePlaces).map((found) => found.values),
				own,
			]);
			const category = await sheetCategory(payload.typeId, state.category);
			return `${sheetHead({
				...(id === undefined ? {} : { id }),
				state,
				...(category ? { category } : {}),
				proposers: sheetNames(state.proposers, await registry()),
			})}${inner}`;
		});

		// One stored sheet per motion a protocol decides.
		ctx.hooks.before("export.publish.extra", async (payload) => {
			const { protocolId } = payload;
			const { storeDecisionSheets } = await global();
			const summary = await ctx.protocols.get(protocolId);
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "public",
			});
			if (!storeDecisionSheets || summary === undefined || !tree) return;
			const inherited = await load(ctx.db);
			const everyone = await registry();
			const sheets = new Map<
				string,
				{ kind: string; filename: string; html: string }
			>();
			for (const found of occurrencesOf(motionsOf(tree))) {
				const earlier = (
					inherited.get(found.motionId)?.occurrences ?? []
				).filter(
					(other) =>
						inExportsOf(summary.typeId, other) &&
						other.startsAt < summary.date.toString(),
				);
				const state = stateOf([
					...earlier.map((other) => other.values),
					found.values,
				]);
				if (state.status === undefined) continue;
				const category = await sheetCategory(summary.typeId, state.category);
				sheets.set(found.motionId, {
					kind: `${SHEET_KIND}${found.motionId}`,
					filename: `decision-${found.motionId}.pdf`,
					html: sheetPage(
						{
							id: found.motionId,
							state,
							...(category ? { category } : {}),
							proposers: sheetNames(state.proposers, everyone),
						},
						state.body,
					),
				});
			}
			if (sheets.size === 0) return;
			return { extras: [...(payload.extras ?? []), ...sheets.values()] };
		});

		ctx.routes.add({
			method: "GET",
			path: "/sheets/:protocolId/:id",
			permission: PERMISSION_READ,
			handler: async (_input, { params }) => {
				const found = await ctx.protocols.readStoredExport({
					protocolId: params.protocolId!,
					kind: `${SHEET_KIND}${params.id}`,
				});
				if (found === undefined) {
					return new Response(null, { status: 404 });
				}
				return new Response(new Uint8Array(found.bytes), {
					headers: {
						"content-type": "application/pdf",
						"content-disposition": `attachment; filename="${found.filename}"`,
						"cache-control": "private, no-store",
					},
				});
			},
		});

		// -- Settings -------------------------------------------------------------------------------

		ctx.actions.define("categories", {
			...declared.categories,
			permission: PERMISSION_ADMIN,
			handler: async () => ({ categories: (await global()).categories }),
		});

		ctx.actions.define("saveCategories", {
			...declared.saveCategories,
			permission: PERMISSION_ADMIN,
			handler: async (input, { db }) => {
				const kept = new Set(input.categories.map((category) => category.key));
				const removed = (await global()).categories.filter(
					(category) => !kept.has(category.key),
				);
				const inUse: { key: string; types: string[] }[] = [];
				if (removed.length > 0) {
					// Every type that uses the category, also those the admin's groups cannot read.
					const types = await ctx.asSystem(() => ctx.types.readable());
					const defaults = await Promise.all(
						types.map(async (type) => ({
							name: type.name,
							key: (await settingsOf(type.id)).defaultCategory,
						})),
					);
					for (const { key } of removed) {
						const names = defaults
							.filter((type) => type.key === key)
							.map((type) => type.name);
						if (names.length > 0) inUse.push({ key, types: names });
					}
				}
				if (inUse.length === 0) {
					await ctx.settings.global.set({ categories: input.categories });
					await ctx.audit.write(db, {
						action: "categories.saved",
						data: { categories: input.categories.map((entry) => entry.key) },
					});
				}
				return { inUse };
			},
		});

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async (input) => {
				const [{ categories }, settings] = await Promise.all([
					global(),
					settingsOf(input.typeId),
				]);
				const directory = people();
				const groupId = settings.proposerGroup;
				return {
					people: directory !== undefined,
					categories: categories.map((category) => ({
						key: category.key,
						label: category.label,
						majorityPlaceholder: category.allowMajorityPlaceholder === true,
					})),
					...(settings.defaultCategory
						? { defaultCategory: settings.defaultCategory }
						: {}),
					allowMajorityPlaceholder: settings.allowMajorityPlaceholder,
					...(groupId ? { proposerGroup: { groupId } } : {}),
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async (input, { db }) => {
				const { categories } = await global();
				const key = input.defaultCategory;
				if (key && !categories.some((category) => category.key === key)) {
					return { unknownCategory: true };
				}
				// `null` clears a setting.
				await ctx.settings.type(input.typeId).set({
					defaultCategory: key || null,
					allowMajorityPlaceholder: input.allowMajorityPlaceholder,
					proposerGroup: input.proposerGroup || null,
				} as never);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: input.typeId,
				});
				return { unknownCategory: false };
			},
		});

		// What `builtin:meetings` reads to follow an approval motion and to offer motions in its picker, and what a
		// plugin that runs votes reads and writes.
		const infoOf = ({ stored: { motion }, view }: Visible): MotionInfo => {
			const { state } = view;
			const category = state.category ?? motion.effectiveCategory;
			return {
				id: motion.id,
				typeId: motion.typeId,
				...(state.status === undefined ? {} : { status: state.status }),
				...(state.rationale === undefined
					? {}
					: { rationale: state.rationale }),
				...(state.votes === undefined ? {} : { votes: state.votes }),
				...(category === null ? {} : { category }),
				proposers: state.proposers,
				tags: state.tags,
				body: state.body,
				draft: motion.draft,
				outside: decidedOutside(view) !== undefined,
				createdOn: view.occurrences[0]!.startsAt.slice(0, 10),
				protocolIds: [...new Set(view.places.map((found) => found.protocolId))],
			};
		};
		const find = async (query: MotionQuery): Promise<MotionInfo[]> => {
			if (!(await ctx.permissions.allows({ permission: PERMISSION_READ }))) {
				return [];
			}
			const plain = (name: string) => name.replace(/^[@#]/, "").toLowerCase();
			const any = (
				wanted: readonly string[] | undefined,
				values: readonly string[],
			) => {
				if (wanted === undefined) return true;
				const names = new Set(values.map(plain));
				return wanted.some((name) => names.has(plain(name)));
			};
			return (await visible(ctx.db, query.ids))
				.map(infoOf)
				.filter(
					(found) =>
						any(query.status, [found.status ?? "undecided"]) &&
						any(query.category, [found.category ?? ""]) &&
						any(query.proposer, found.proposers) &&
						any(query.tag, found.tags) &&
						any(query.typeIds, [found.typeId]) &&
						(query.protocolId === undefined ||
							found.protocolIds.includes(query.protocolId)),
				)
				.sort(newestFirst);
		};

		return exportsFor((caller): MotionsExports => ({
			get: async (motionId) => (await find({ ids: [motionId] }))[0],
			list: (query = {}) => find(query),
			setStatus: async ({ protocolId, motionId, status, rationale }) => {
				if (status !== "open") {
					await requireDecidable(protocolId, motionId, status, "plugin");
				}
				let found = false;
				await editMotion(protocolId, motionId, (data) => {
					found = true;
					return decidedData(data, status, rationale);
				});
				return { found };
			},
			decisionOf: (motionId) =>
				decisionOf(ctx.db, motionId, ctx.access.canRead),
			motionsOfType: async (input) =>
				(await ctx.types.readable()).some((type) => type.id === input.typeId)
					? motionsOfType(ctx.db, input)
					: [],
			motionsIn: async (protocolId) => {
				const summary = await ctx.protocols.get(protocolId);
				const tree = await ctx.protocols.readTree(protocolId, {
					version: "public",
				});
				if (summary === undefined || tree === undefined) return [];
				const [{ categories }, { defaultCategory }, issued, inherited] =
					await Promise.all([
						global(),
						settingsOf(summary.typeId),
						issuedIds(ctx.db),
						// Only for the category, which decides how the votes count.
						ctx.asSystem(() =>
							inheritedFor(protocolId, summary.date.toString()),
						),
					]);
				const found = new Map<string, MotionInText>();
				for (const { motionId, values } of occurrencesOf(
					issuedOnly(motionsOf(tree), issued),
				)) {
					if (found.has(motionId)) continue;
					const category = effectiveCategory(
						values.category ?? inherited.get(motionId)?.category,
						defaultCategory,
					);
					const rule = categories.find(
						(entry) => entry.key === category?.key,
					)?.rule;
					found.set(motionId, {
						motionId,
						body: values.body ?? "",
						...(values.status === undefined ? {} : { status: values.status }),
						voted: values.votes !== undefined,
						weighted: rule !== undefined && isWeighted(rule),
					});
				}
				return [...found.values()];
			},
			recordVote: async ({
				protocolId,
				motionId,
				votes,
				weightedVotes,
				time,
			}) => {
				let found = false;
				await editMotion(protocolId, motionId, (data) => {
					found = true;
					const next: Record<string, unknown> = { ...data, votes };
					// The rest of an earlier vote goes with it.
					delete next.casting;
					for (const [key, value] of [
						["weightedVotes", weightedVotes],
						["time", time],
					] as const) {
						if (value === undefined) delete next[key];
						else next[key] = value;
					}
					return next;
				});
				return { found };
			},
			categories: async () =>
				(await global()).categories.map(({ key, label, rule }) => ({
					key,
					label,
					rule,
					weighted: isWeighted(rule),
				})),
			judgeVote: ({ rule, votes, weights, present, members }) => {
				const outcome = outcomeOf(
					// The other plugin may have kept the rule for a while.
					v.parse(categorySchema.entries.rule, rule),
					{
						heads: votes,
						...(weights === undefined ? {} : { weighted: weights }),
					},
					{
						present: present.heads,
						presentWeight: present.weight,
						members: members.heads,
						membersWeight: members.weight,
						meetingQuorum: null,
					},
					"against",
				);
				if (outcome.status === undefined) return outcome;
				return {
					status: outcome.status,
					...(outcome.belowQuorum ? { belowQuorum: true } : {}),
				};
			},
			createOutside: async ({ decidedAt, ...input }) => {
				requireSystem(ctx, "createOutside");
				const motionId = await createOutside(projection(), {
					...v.parse(outsideInput, input),
					pluginId: caller,
					decidedAt: decidedAt.toString({ smallestUnit: "second" }),
				});
				return { motionId };
			},
			recordOutside: async ({ motionId, protocolId }) => {
				requireSystem(ctx, "recordOutside");
				return {
					found: await recordOutside(projection(), {
						pluginId: caller,
						motionId,
						protocolId,
					}),
				};
			},
		}));
	},
});
