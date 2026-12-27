/*
 * How the rule editor asks a plugin what one of its rule actions would do (`preview` and `test` of a `RuleActionDef`):
 * the schemas of the plugin's actions that answer.
 */
import * as v from "valibot";

/**
 * The input and output of an action that answers a preview or a test: spread it into the action's declaration. The
 * settings are those on the screen, saved or not, so the handler checks them against the schema of the rule action.
 * People who set up rules hold `core:meeting-type.manage` for the type, which `typeId` names.
 */
export const rulePreview = {
	input: v.object({
		typeId: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
		/** The protocol to try the action with; one of the type's, which the handler checks. */
		protocolId: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
		/** The language to try it in, one of the instance's. */
		locale: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
		config: v.record(v.string(), v.unknown()),
	}),
	output: v.union([
		/** What the action would write. */
		v.object({ title: v.optional(v.string()), text: v.string() }),
		/** What happened, or why there is nothing to show, in the language of the page. */
		v.object({ notice: v.string() }),
	]),
};

export type RulePreviewInput = v.InferOutput<typeof rulePreview.input>;
export type RulePreviewAnswer = v.InferOutput<typeof rulePreview.output>;
