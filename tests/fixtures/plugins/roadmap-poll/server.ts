import { ActionAbort, defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type {} from "@tingbok/plugin-sdk/builtin/people";
import { randomUUID } from "node:crypto";
import * as v from "valibot";
import { declared } from "./actions.js";
import type { Ballots } from "./ballots.js";
import { m } from "./i18n.gen.js";
import manifest from "./manifest.js";

/** A poll as it is stored; the votes are in its ballot. */
const record = v.object({
	pollId: v.string(),
	typeId: v.string(),
	question: v.string(),
	ballotId: v.string(),
	path: v.optional(v.string()),
});
type Poll = v.InferOutput<typeof record>;

export default defineServer({
	manifest,
	actions: declared,
	setup: ({
		actions,
		asSystem,
		permissions,
		plugins,
		protocols,
		storage,
		types,
	}) => {
		const people = () => plugins.get("builtin:people")!;
		const ballots = () => plugins.get("tingbok:ballots") as Ballots;
		const permission = "roadmap:poll.use";

		const keyOf = (pollId: string) => `polls/${pollId}.json`;
		const save = (poll: Poll) =>
			storage.put(
				keyOf(poll.pollId),
				new TextEncoder().encode(JSON.stringify(poll)),
			);
		const load = async (key: string) =>
			v.parse(
				record,
				JSON.parse(new TextDecoder().decode(await storage.get(key))),
			);
		/** A poll by an id that came from outside. */
		const pollOf = async (pollId: string) => {
			const found = (await storage.list({ prefix: "polls/" })).find(
				({ key }) => key === keyOf(pollId),
			);
			if (found === undefined) throw new ActionAbort(m.gone);
			return load(found.key);
		};
		const personOf = async (userId: string | undefined) =>
			userId === undefined
				? undefined
				: (await people().personOfUser(userId))?.personId;

		actions.define("targets", {
			...declared.targets,
			permission,
			handler: async () => {
				const targets: { id: string; name: string }[] = [];
				for (const { id, name } of await types.readable()) {
					const mayCreate = await permissions.allows({
						permission: "core:protocol.create",
						resource: { typeId: id },
					});
					if (mayCreate) targets.push({ id, name });
				}
				return targets;
			},
		});
		actions.define("list", {
			...declared.list,
			permission,
			handler: async (_input, { actor }) => {
				const personId = await personOf(actor.id);
				const files = await storage.list({ prefix: "polls/" });
				return Promise.all(
					files.map(async ({ key }) => {
						const { pollId, question, ballotId, path } = await load(key);
						// The ballots know the voters only, and trust this plugin to say who asks.
						const ballot =
							personId === undefined
								? undefined
								: await asSystem(() =>
										ballots().forVoter({ ballotId, personId }),
									);
						return {
							pollId,
							question,
							path,
							ballot: ballot && {
								...ballot,
								options: ballot.options && [...ballot.options],
							},
						};
					}),
				);
			},
		});
		actions.define("open", {
			...declared.open,
			permission: "core:protocol.create",
			meetingType: "typeId",
			handler: async ({ typeId, question, dates }) => {
				const pollId = randomUUID();
				const everybody = await people().listPeople({ kinds: ["member"] });
				const opened = await asSystem(() =>
					ballots().open({
						ref: pollId,
						question,
						mode: "named",
						options: dates.map((date) => ({
							id: date,
							label: Temporal.PlainDate.from(date).toLocaleString("en", {
								dateStyle: "full",
							}),
						})),
						voters: everybody.map(({ personId }) => ({
							personId,
							heads: 1,
							weight: 1,
							represented: [],
						})),
					}),
				);
				await save({ pollId, typeId, question, ballotId: opened!.ballotId });
				return { pollId };
			},
		});
		actions.define("vote", {
			...declared.vote,
			permission,
			handler: async ({ pollId, option }, { actor }) => {
				const { ballotId } = await pollOf(pollId);
				const personId = await personOf(actor.id);
				if (personId === undefined) return { outcome: "not-a-voter" as const };
				const outcome = await asSystem(() =>
					ballots().vote({ ballotId, personId, option }),
				);
				return { outcome };
			},
		});
		actions.define("close", {
			...declared.close,
			permission,
			handler: async ({ pollId }) => {
				const poll = await pollOf(pollId);
				const mayCreate = await permissions.allows({
					permission: "core:protocol.create",
					resource: { typeId: poll.typeId },
				});
				if (!mayCreate) throw new ActionAbort(m.gone);
				const ballot = await asSystem(async () => {
					await ballots().close(poll.ballotId);
					return ballots().get(poll.ballotId);
				});
				// The most votes; among equals the earliest date.
				const [chosen] = Object.entries(ballot!.result!.counts).toSorted(
					([a, votesA], [b, votesB]) => votesB - votesA || (a < b ? -1 : 1),
				);
				const { protocolId } = await protocols.create({
					typeId: poll.typeId,
					originKey: `roadmap:poll/${pollId}`,
					date: Temporal.PlainDate.from(chosen![0]),
				});
				const { slug } = (await protocols.get(protocolId))!;
				await save({ ...poll, path: `/protocols/${slug}` });
				return {};
			},
		});
	},
});
