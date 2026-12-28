import { definePlugin, referenceLink } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	COMPACT_VOTES,
	DECISION_ALIAS,
	MOTION_LANG,
	motionBlock,
	STATUSES,
} from "./block.ts";
import { categoriesSchema } from "./category.ts";
import { m } from "./i18n.gen.js";
import {
	BELOW_QUORUM_RULE,
	belowQuorum,
	CASTING_RULE,
	castingVote,
	decisionRefused,
	outsideProposerGroup,
	PROPOSER_GROUP_RULE,
	REFUSED_RULE,
	VOTE_TOTAL_RULE,
	voteTotal,
	WEIGHTED_VOTES_RULE,
	weightedVotes,
} from "./lint.ts";

/** The instance settings. The categories have a panel of their own, which guards a category that is in use. */
export const globalSettings = v.object({
	categories: v.optional(
		v.pipe(categoriesSchema, v.metadata({ custom: true })),
		[],
	),
	storeDecisionSheets: v.optional(
		v.pipe(v.boolean(), v.title("plugin_builtin_motions_setting_store_sheets")),
		true,
	),
});

/** What one meeting type says about its motions; the plugin's section of the meeting type form edits it. */
export const typeSettings = v.object({
	/** The key of the category of a motion that names none. */
	defaultCategory: v.optional(v.pipe(v.string(), v.maxLength(40))),
	allowMajorityPlaceholder: v.optional(v.boolean(), false),
	/** The people group proposers must belong to. */
	proposerGroup: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(100),
			v.metadata({ widget: "people-group" }),
		),
	),
});

export default definePlugin({
	id: "builtin:motions",
	version: "0.10.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	// All optional: without people proposers are plain text, without attendance a rule that reads head counts
	// is not evaluated, without a printer there is no print action.
	// `recordVote` and `setStatus` write what another plugin found out, such as a closed ballot's result.
	protocolAccess: ["edit"],
	dependencies: {
		optional: {
			"builtin:people": "^0.7.0",
			"builtin:attendance": ">=0.8.0 <0.10.0",
			"builtin:printer": "^0.4.0",
			"builtin:search": ">=0.1.0 <0.4.0",
		},
	},
	hookPoints: [
		{ name: "motion.outcome", modes: ["resolve"] },
		{ name: "motion.before-decide", modes: ["collect"] },
	],
	slots: [{ name: "motion.card" }, { name: "motion.page" }],
	components: [{ name: "MotionCard" }, { name: "VoteBar" }],
	permissions: [
		{
			id: "builtin:motions.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
	],
	settings: { global: globalSettings, meetingType: typeSettings },
	// No nesting rules: a motion is never internal, never inside another block and holds none.
	syntax: [
		{
			lang: MOTION_LANG,
			aliases: [DECISION_ALIAS],
			bare: "markdown",
			body: "markdown",
			schema: motionBlock,
			insert: {
				label: m.insert_motion,
				icon: "gavel",
				order: 32,
				defaultData: {},
			},
			abbreviation: {
				enums: Object.fromEntries(STATUSES.map((word) => [word, "status"])),
				positional: [{ pattern: COMPACT_VOTES, field: "votes" }],
				mention: "proposers",
			},
			identity: {
				namespace: "M",
				activation: "compile",
				assign: async () => undefined,
				resolve: (id) =>
					/^M-\d+$/.test(id)
						? referenceLink(id, `/x/builtin/motions/${id}`)
						: undefined,
			},
			docs: {
				description: m.docs_motion,
				example: [
					"```motion",
					"---",
					"status: accepted",
					"votes: 5/1/2",
					"proposers: [anna]",
					"tags: [finances]",
					"---",
					"We buy a projector for at most 600 euros.",
					"```",
				].join("\n"),
				shorthand: "motion accepted 5/1/2 @anna #finances: We buy a projector",
			},
			lintRules: [
				{
					id: PROPOSER_GROUP_RULE,
					level: "warn",
					check: outsideProposerGroup,
				},
				{ id: REFUSED_RULE, level: "error", check: decisionRefused },
				{ id: VOTE_TOTAL_RULE, level: "info", check: voteTotal },
				{ id: BELOW_QUORUM_RULE, level: "warn", check: belowQuorum },
				{ id: CASTING_RULE, level: "warn", check: castingVote },
				{ id: WEIGHTED_VOTES_RULE, level: "warn", check: weightedVotes },
			],
		},
	],
	docs: { dir: "docs" },
});
