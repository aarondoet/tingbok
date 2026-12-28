/*
 * The plain values the plugin shares between its server, its pages and the block in the minutes, and what other
 * plugins see of it: the events of a resolution.
 */

/** The block that records a resolution in the minutes. */
export const BLOCK_LANG = "circulation";

/** `invalid`: too few people voted. `withdrawn`: taken back before the end. */
export const STATES = [
	"draft",
	"open",
	"accepted",
	"declined",
	"invalid",
	"withdrawn",
] as const;
export type State = (typeof STATES)[number];

/** The states of a resolution that is over. */
export const ENDED = [
	"accepted",
	"declined",
	"invalid",
	"withdrawn",
] as const satisfies readonly State[];
export type Ended = (typeof ENDED)[number];

export const MODES = ["named", "secret"] as const;
export type Mode = (typeof MODES)[number];

/** Why a resolution is invalid: too few votes for the kind, or for the quorum of its vote category. */
export type Invalid = "participation" | "quorum";

export const NUMBER = /^R-[1-9]\d{0,8}$/;
export const numberOf = (number: number): string => `R-${number}`;

export const NAME_MAX = 100;
export const TITLE_MAX = 200;
export const TEXT_MAX = 20_000;
export const COMMENT_MAX = 2000;
export const KINDS_MAX = 50;
export const FILES_MAX = 10;
export const FILE_BYTES_MAX = 10 * 1024 * 1024;
export const FILE_NAME_MAX = 200;
export const DAYS_MAX = 90;

/** The votes for a resolution, by heads or by weight. */
export interface Counts {
	for: number;
	against: number;
	abstain: number;
}

/** What a webhook or another plugin learns of a resolution. */
export interface ResolutionEvent {
	resolutionId: string;
	/** `R-<n>`. */
	number: string;
	typeId: string;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginEvents {
		/** The vote on a resolution began. */
		"tingbok:circulation/resolution.started": ResolutionEvent;
		/** A resolution is over: accepted, declined, invalid or withdrawn. */
		"tingbok:circulation/resolution.closed": ResolutionEvent & { state: Ended };
	}
}
