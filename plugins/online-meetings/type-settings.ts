/*
 * The settings of a meeting type as its form saves them: what is missing or not allowed, and what is stored. The
 * secrets go in only: a form learns whether one is stored.
 */
import type { TypeSettings } from "./manifest.ts";
import { OPEN_MINUTES_MAX } from "./manifest.ts";
import { bigBlueButtonUrlOf, jitsiUrlOf } from "./servers.ts";

/** What keeps a form from being saved; the form explains each. */
export const PROBLEMS = [
	"provider",
	"open-minutes",
	"jitsi-url",
	"jitsi-secret",
	"bbb-url",
	"bbb-secret",
] as const;

export type Problem = (typeof PROBLEMS)[number];

/** What the form sends: a secret that is left empty stays as it is. */
export type TypeForm = Required<TypeSettings>;

/** The changes to store: only of what the form shows. `null` clears a setting, an empty secret keeps the stored one. */
type Patch = Partial<{
	[K in keyof TypeSettings]: NonNullable<TypeSettings[K]> | null;
}>;

/**
 * Checks a form against the stored settings. A secret belongs to one server: with a new address it has to be
 * entered again, so that nobody can send what it signs to a server of their own. `offered` knows the services of
 * other plugins; the stored one may stay while its plugin is off.
 */
export function checkForm(
	form: TypeForm,
	stored: TypeSettings,
	offered: (provider: string) => boolean,
): { problem: Problem } | { patch: Patch } {
	const { provider, openMinutes } = form;
	if (provider === "none") return { patch: { provider } };
	if (
		!Number.isInteger(openMinutes) ||
		openMinutes < 0 ||
		openMinutes > OPEN_MINUTES_MAX
	) {
		return { problem: "open-minutes" };
	}
	const chosen = { provider, openMinutes };

	if (provider === "jitsi") {
		const { jitsiAppId, jitsiSecret } = form;
		const jitsiUrl = jitsiUrlOf(form.jitsiUrl);
		if (jitsiUrl === undefined) return { problem: "jitsi-url" };
		// Without an app ID the server takes no tokens, so there is nothing to sign.
		if (jitsiAppId === "") {
			return { patch: { ...chosen, jitsiUrl, jitsiAppId, jitsiSecret: null } };
		}
		const keeps =
			stored.jitsiSecret !== undefined &&
			stored.jitsiUrl === jitsiUrl &&
			stored.jitsiAppId === jitsiAppId;
		return jitsiSecret === "" && !keeps
			? { problem: "jitsi-secret" }
			: { patch: { ...chosen, jitsiUrl, jitsiAppId, jitsiSecret } };
	}

	if (provider !== "bigbluebutton") {
		return offered(provider) || provider === stored.provider
			? { patch: chosen }
			: { problem: "provider" };
	}

	const { bbbSecret } = form;
	const bbbUrl = bigBlueButtonUrlOf(form.bbbUrl);
	if (bbbUrl === undefined) return { problem: "bbb-url" };
	const keeps = stored.bbbSecret !== undefined && stored.bbbUrl === bbbUrl;
	return bbbSecret === "" && !keeps
		? { problem: "bbb-secret" }
		: { patch: { ...chosen, bbbUrl, bbbSecret } };
}
