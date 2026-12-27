/* How statuses, votes and reasons read, for the pages, the card and the sheet. */
import type { MotionStatus, Votes } from "./block.ts";
import { m } from "./i18n.gen.js";
import { PLACEHOLDER } from "./block.ts";
import type { ProposalReason } from "./proposal.ts";

export const STATUS_NAMES = {
	accepted: m.status_accepted,
	declined: m.status_declined,
} as const;

export const statusLabel = (status: MotionStatus | undefined): string =>
	status === undefined ? m.status_undecided() : STATUS_NAMES[status]();

export const STATUS_COLOURS = {
	accepted: "success",
	declined: "danger",
} as const;

export const statusColour = (status: MotionStatus | undefined) =>
	status === undefined ? "neutral" : STATUS_COLOURS[status];

/** The counts of a vote as they read, `M` in words. */
export function votesText(votes: Votes): string {
	const [yes, against, abstain] =
		typeof votes === "string"
			? votes.split("/")
			: ([votes.for, votes.against, votes.abstain].map((entry) =>
					Array.isArray(entry) ? String(entry.length) : (entry ?? "0"),
				) as string[]);
	return m.votes_text({
		for: yes === PLACEHOLDER ? m.votes_majority() : yes!,
		against: against!,
		abstain: abstain!,
	});
}

const REASONS: Record<ProposalReason, () => string> = {
	"no-attendance": m.reason_no_attendance,
	"no-members": m.reason_no_members,
	quorum: m.reason_quorum,
	placeholder: m.reason_placeholder,
	"weighted-votes": m.reason_weighted_votes,
	casting: m.reason_casting,
	"placeholder-not-allowed": m.reason_placeholder_not_allowed,
	"unknown-category": m.reason_unknown_category,
};

export const reasonText = (reason: ProposalReason): string => REASONS[reason]();

/** What a refused action says to the user: the reason it was given, else `fallback`. */
export function refusalText(thrown: unknown, fallback: string): string {
	const { body } = thrown as { body?: { code?: unknown; message?: unknown } };
	return body?.code === "action-refused" ? String(body.message) : fallback;
}
