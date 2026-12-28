/* The badges of a protocol: which roles are missing or that everybody signed, and who signed when. */
import type { ProtocolBadge } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { ProtocolView } from "./actions.ts";
import { m } from "./i18n.gen.js";

/** The app shows no longer label. */
const LABEL_MAX = 200;
const fitting = (label: string): string =>
	label.length <= LABEL_MAX ? label : `${label.slice(0, LABEL_MAX - 1)}…`;

const dayOf = (wallTime: string) =>
	Temporal.PlainDate.from(wallTime.slice(0, 10));

export function signatureBadges({
	state,
	roles,
}: Pick<ProtocolView, "state" | "roles">): ProtocolBadge[] {
	const missing = roles.filter(({ signature }) => signature === undefined);
	return [
		state === "signed"
			? { label: m.badge_signed(), tone: "success" }
			: {
					label: fitting(
						m.badge_missing({ roles: missing.map(({ name }) => name) }),
					),
					tone: "neutral",
				},
		...roles.flatMap(({ name: role, signature }): ProtocolBadge[] =>
			signature === undefined
				? []
				: [
						{
							label: fitting(
								m.badge_signature({
									role,
									name: signature.name ?? m.name_removed(),
									date: dayOf(signature.at),
								}),
							),
							tone: "neutral",
						},
					],
		),
	];
}

/** Tells the readers of the internal parts that a protocol was signed before its publication ended. */
export const voidBadge = (voidedAt: string): ProtocolBadge => ({
	label: m.badge_void({ date: dayOf(voidedAt) }),
	tone: "warning",
});
