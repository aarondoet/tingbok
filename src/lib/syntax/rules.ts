/*
 * The core rule catalogue: every rule the host itself reports, with its ID, level, scope and the
 * key of its message (in the `messages/` catalogues). Plugins declare their own rules through the
 * syntax contribution contract; core's rules live here.
 *
 * A rule's level decides whether its diagnostics block publishing and whether a suppression may
 * name it (see `blocksPublishing` and `isSuppressible` in `diagnostics.ts`). The scope says where
 * the rule runs: `block` rules once per agenda block, `document` rules once on the combined tree.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { DiagnosticLevel } from "./diagnostics.ts";

/** Where a rule runs: once per agenda block, or once on the combined tree. */
export type RuleScope = "block" | "document";

/** One core rule. */
export interface CoreRule {
	/** `core/<kebab-case>`. */
	readonly id: string;
	readonly level: DiagnosticLevel;
	readonly scope: RuleScope;
	/** The message key in the `messages/` catalogues. */
	readonly message: string;
	/** Former IDs that suppressions may still name. */
	readonly aliases?: readonly string[];
}

/** The core catalogue, in the order of the rule table. */
export const CORE_RULES: readonly CoreRule[] = [
	{
		id: "core/schema-invalid",
		level: "error",
		scope: "block",
		message: "diagnostic_schema_invalid",
	},
	{
		id: "core/date-missing",
		level: "critical",
		scope: "block",
		message: "diagnostic_date_missing",
	},
	{
		id: "core/date-ambiguous",
		level: "critical",
		scope: "block",
		message: "diagnostic_date_ambiguous",
	},
	{
		id: "core/duplicate-id",
		level: "critical",
		scope: "document",
		message: "diagnostic_duplicate_id",
	},
	{
		id: "core/body-not-allowed",
		level: "error",
		scope: "block",
		message: "diagnostic_body_not_allowed",
	},
	{
		id: "core/lint-crashed",
		level: "critical",
		scope: "block",
		message: "diagnostic_lint_crashed",
	},
	{
		id: "core/unknown-block",
		level: "critical",
		scope: "block",
		message: "diagnostic_unknown_block",
	},
	{
		id: "core/nesting",
		level: "critical",
		scope: "block",
		message: "diagnostic_nesting",
	},
	{
		id: "core/external-image",
		level: "critical",
		scope: "document",
		message: "diagnostic_external_image",
	},
	{
		id: "core/image-attachment",
		level: "critical",
		scope: "document",
		message: "diagnostic_image_attachment",
	},
	{
		id: "core/image-alt",
		level: "warn",
		scope: "block",
		message: "diagnostic_image_alt",
	},
	{
		id: "core/unknown-id",
		level: "error",
		scope: "document",
		message: "diagnostic_unknown_id",
	},
	{
		id: "core/unresolved-mention",
		level: "warn",
		scope: "block",
		message: "diagnostic_unresolved_mention",
	},
	{
		id: "core/ambiguous-mention",
		level: "warn",
		scope: "block",
		message: "diagnostic_ambiguous_mention",
	},
	{
		id: "core/archived-reference",
		level: "info",
		scope: "block",
		message: "diagnostic_archived_reference",
	},
	{
		id: "core/assignees-without-people",
		level: "warn",
		scope: "block",
		message: "diagnostic_assignees_without_people",
	},
	{
		id: "core/vote-unknown-name",
		level: "warn",
		scope: "block",
		message: "diagnostic_vote_unknown_name",
	},
	{
		id: "core/guest-vote",
		level: "info",
		scope: "block",
		message: "diagnostic_guest_vote",
	},
	{
		id: "core/majority-placeholder-not-allowed",
		level: "error",
		scope: "block",
		message: "diagnostic_majority_placeholder_not_allowed",
	},
	{
		id: "core/majority-not-evaluable",
		level: "warn",
		scope: "block",
		message: "diagnostic_majority_not_evaluable",
	},
	{
		id: "core/unknown-category",
		level: "warn",
		scope: "block",
		message: "diagnostic_unknown_category",
	},
	{
		id: "core/unknown-proposer",
		level: "warn",
		scope: "block",
		message: "diagnostic_unknown_proposer",
	},
	{
		id: "core/proposer-absent",
		level: "info",
		scope: "block",
		message: "diagnostic_proposer_absent",
	},
	{
		id: "core/reminder-relative",
		level: "info",
		scope: "block",
		message: "diagnostic_reminder_relative",
	},
	{
		id: "core/reminder-in-past",
		level: "warn",
		scope: "block",
		message: "diagnostic_reminder_in_past",
	},
	{
		id: "core/unknown-key",
		level: "warn",
		scope: "block",
		message: "diagnostic_unknown_key",
	},
	{
		id: "core/internal-title",
		level: "info",
		scope: "block",
		message: "diagnostic_internal_title",
	},
	{
		id: "core/redundant-internal",
		level: "info",
		scope: "document",
		message: "diagnostic_redundant_internal",
	},
	{
		id: "core/unknown-flag",
		level: "warn",
		scope: "block",
		message: "diagnostic_unknown_flag",
	},
	{
		id: "core/unknown-status",
		level: "warn",
		scope: "block",
		message: "diagnostic_unknown_status",
	},
	{
		id: "core/malformed-attributes",
		level: "warn",
		scope: "block",
		message: "diagnostic_malformed_attributes",
	},
	{
		id: "core/status-reopened",
		level: "info",
		scope: "document",
		message: "diagnostic_status_reopened",
	},
	{
		id: "core/id-body-changed",
		level: "info",
		scope: "document",
		message: "diagnostic_id_body_changed",
	},
	{
		id: "core/malformed-suppression",
		level: "warn",
		scope: "document",
		message: "diagnostic_malformed_suppression",
	},
	{
		id: "core/unknown-rule-id",
		level: "warn",
		scope: "document",
		message: "diagnostic_unknown_rule_id",
	},
	{
		id: "core/unsuppressible",
		level: "warn",
		scope: "document",
		message: "diagnostic_unsuppressible",
	},
	{
		id: "core/unused-suppression",
		level: "info",
		scope: "document",
		message: "diagnostic_unused_suppression",
	},
];

const RULES_BY_ID: ReadonlyMap<string, CoreRule> = new Map(
	CORE_RULES.map((rule) => [rule.id, rule]),
);

/** The core rule with this ID (without an instance part), or `undefined`. */
export function coreRule(id: string): CoreRule | undefined {
	return RULES_BY_ID.get(id);
}
