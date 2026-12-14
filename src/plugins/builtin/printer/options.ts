/*
 * Print options (SPEC 9.4): the schema, the defaults of a printer and the precedence rule. The
 * printer's defaults are overridden by the user's setting and then by the per-job choice; a user or a
 * job may change only the keys the administrator lets users change, and the copies are clamped to
 * the printer's maximum.
 */
import * as v from "valibot";

export const SIDES = [
	"one-sided",
	"two-sided-long-edge",
	"two-sided-short-edge",
] as const;
export const COLOR_MODES = ["color", "monochrome"] as const;
export const ORIENTATIONS = ["portrait", "landscape"] as const;
export const QUALITIES = ["draft", "normal", "high"] as const;

/** The media of the default page. */
export const DEFAULT_MEDIA = "iso_a4_210x297mm";

/** Every key of the print options, in the order the settings form shows them. */
export const OPTION_KEYS = [
	"copies",
	"sides",
	"colorMode",
	"media",
	"orientation",
	"pageRanges",
	"quality",
] as const;

export type OptionKey = (typeof OPTION_KEYS)[number];

const pageRanges = v.pipe(
	v.string(),
	v.trim(),
	v.regex(/^\d+(-\d+)?(,\d+(-\d+)?)*$/, "Page ranges look like 1-3,5"),
);

/** The choices every print-options schema shares: their keys and their checks. */
const choices = {
	copies: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
	sides: v.optional(v.picklist(SIDES)),
	colorMode: v.optional(v.picklist(COLOR_MODES)),
	orientation: v.optional(v.picklist(ORIENTATIONS)),
	quality: v.optional(v.picklist(QUALITIES)),
};

/**
 * The print options a job or an administrator's save holds, checked: media names and page ranges are
 * patterns. The settings store the plain form below and the save checks these patterns first.
 */
export const printOptionsSchema = v.object({
	...choices,
	media: v.optional(v.pipe(v.string(), v.regex(/^[a-z0-9_.-]{1,64}$/))),
	pageRanges: v.optional(pageRanges),
});

/** The name of a raw IPP attribute: lower-case words joined by hyphens, as IPP names them. */
export const RAW_ATTRIBUTE_NAME = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * A raw IPP attribute an administrator adds to a printer's jobs. The value is sent as a boolean, a whole
 * number or a keyword (see `rawIppValue` in requests.ts); only the administrator sets it, never a user.
 */
export const rawAttributeSchema = v.object({
	name: v.pipe(
		v.string(),
		v.regex(
			RAW_ATTRIBUTE_NAME,
			"IPP attribute names are lower-case words joined by hyphens",
		),
	),
	value: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
});

/** The defaults an administrator saves for a printer: the print options and the raw IPP attributes. */
export const printerDefaultsSchema = v.object({
	...printOptionsSchema.entries,
	rawIppAttributes: v.optional(v.array(rawAttributeSchema)),
});

/**
 * The print options as the settings hold them: the same keys without patterns, because the settings
 * form accepts only plain text, numbers and choices.
 */
export const printOptionsStored = v.object({
	...choices,
	media: v.optional(v.string()),
	pageRanges: v.optional(v.string()),
	rawIppAttributes: v.optional(
		v.array(v.object({ name: v.string(), value: v.string() })),
	),
});

/** A raw IPP attribute as a printer's defaults hold it. */
export type RawAttribute = { name: string; value: string };

export type PrintOptions = {
	copies: number;
	sides: (typeof SIDES)[number];
	colorMode: (typeof COLOR_MODES)[number];
	media: string;
	orientation: (typeof ORIENTATIONS)[number];
	pageRanges?: string;
	quality?: (typeof QUALITIES)[number];
	/** Set by the administrator on a printer's defaults only; no user or job choice can change it. */
	rawIppAttributes?: readonly RawAttribute[];
};

/** A partial set of options as a setting or a job holds it. */
export type OptionChoice = Partial<PrintOptions>;

/** The options of a printer when the administrator sets none. */
export const BUILT_IN_DEFAULTS: PrintOptions = {
	copies: 1,
	sides: "one-sided",
	colorMode: "color",
	media: DEFAULT_MEDIA,
	orientation: "portrait",
};

/** The largest number of copies an administrator may allow by default. */
export const DEFAULT_MAX_COPIES = 10;

export type PrinterPolicy = {
	defaults: OptionChoice;
	/** The keys a user or a job may change. */
	userOverridable: readonly OptionKey[];
	maxCopies: number;
};

/** The choice, restricted to the keys the printer lets users change (and without undefined values). */
function allowed(
	choice: OptionChoice | undefined,
	overridable: readonly OptionKey[],
): OptionChoice {
	const out: Record<string, unknown> = {};
	if (choice === undefined) return out;
	for (const key of overridable) {
		if (choice[key] !== undefined) out[key] = choice[key];
	}
	return out as OptionChoice;
}

/**
 * The options a print uses: the built-in defaults, the printer's defaults, the user's setting and the
 * job's choice, in that order. The user's setting and the job's choice may change only the keys the
 * printer lets users change; the copies are clamped to 1 through the printer's maximum.
 */
export function resolvePrintOptions(
	policy: PrinterPolicy,
	user: OptionChoice | undefined,
	job: OptionChoice | undefined,
): PrintOptions {
	// The built-in defaults set every key the merge needs, so the copies are always a number here.
	const merged: PrintOptions = {
		...BUILT_IN_DEFAULTS,
		...policy.defaults,
		...allowed(user, policy.userOverridable),
		...allowed(job, policy.userOverridable),
	};
	const copies = Math.min(
		Math.max(merged.copies, 1),
		Math.max(policy.maxCopies, 1),
	);
	return { ...(merged as PrintOptions), copies };
}
