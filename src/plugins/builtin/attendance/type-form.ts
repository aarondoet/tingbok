/*
 * What the attendance section of the meeting type form sends, and how it becomes the type's settings. Numbers
 * arrive as typed, so a wrong one names its field instead of being dropped.
 */
import * as v from "valibot";
import { typeSettings } from "./settings.ts";

/** A number as typed: a form field of a few digits, empty for none. */
const typed = v.pipe(v.string(), v.trim(), v.maxLength(20));

export const typeForm = v.object({
	/** The people group of the expected members; empty for none. */
	expectedGroup: v.pipe(v.string(), v.maxLength(64)),
	maxProxies: typed,
	quorumMin: typed,
	quorumNum: typed,
	quorumDen: typed,
	quorumStrict: v.boolean(),
	quorumWeighted: v.boolean(),
});

export type TypeForm = v.InferOutput<typeof typeForm>;

/** The field a save was refused for. */
export const PROBLEMS = ["max-proxies", "quorum-min", "quorum-share"] as const;
export type Problem = (typeof PROBLEMS)[number];

/** A typed whole number, `null` for none, `NaN` for anything else. */
const numberOf = (text: string): number | null =>
	text === "" ? null : /^\d+$/.test(text) ? Number(text) : Number.NaN;

const textOf = (value: number | undefined): string =>
	value === undefined ? "" : String(value);

/** The form of the stored settings. */
export function formOf(stored: v.InferOutput<typeof typeSettings>): TypeForm {
	const { expectedGroup, maxProxies, quorum } = stored;
	return {
		expectedGroup: expectedGroup ?? "",
		maxProxies: textOf(maxProxies),
		quorumMin: textOf(quorum?.min),
		quorumNum: textOf(quorum?.num),
		quorumDen: textOf(quorum?.den),
		quorumStrict: quorum?.strict === true,
		quorumWeighted: quorum?.weighted === true,
	};
}

/**
 * The settings a form stands for (`null` clears one), or the field that is wrong. A share needs both numbers and is
 * at most the whole, as `quorumOfSetting` reads it: anything else would silently be no share.
 */
export function settingsOfForm(form: TypeForm) {
	const maxProxies = numberOf(form.maxProxies);
	const min = numberOf(form.quorumMin);
	const num = numberOf(form.quorumNum);
	const den = numberOf(form.quorumDen);
	const { maxProxies: proxies, quorum } = typeSettings.entries;
	if (!v.is(proxies, maxProxies ?? undefined)) {
		return { problem: "max-proxies" as const };
	}
	if (!v.is(quorum, { min: min ?? undefined })) {
		return { problem: "quorum-min" as const };
	}
	const none = num === null && den === null;
	if (
		!none &&
		(num === null || den === null || num > den || !v.is(quorum, { num, den }))
	) {
		return { problem: "quorum-share" as const };
	}
	return {
		settings: {
			expectedGroup: form.expectedGroup || null,
			maxProxies,
			quorum: {
				min,
				num,
				den,
				strict: form.quorumStrict,
				weighted: form.quorumWeighted,
			},
		},
	};
}
