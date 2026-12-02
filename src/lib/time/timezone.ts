/**
 * The instance time zone. This module is the only place that reads `process.env.TZ`; the rest of
 * the app obtains zones through it.
 */
import { Temporal } from "#lib/time/temporal.ts";

export type InstanceZone = {
	/** An IANA time zone id, e.g. `Europe/Berlin`. */
	zone: string;
	/** `TZ` when the variable is set, `system` when the process's default zone is used. */
	source: "TZ" | "system";
};

/** True for a named IANA zone (or an alias such as `UTC`); offsets like `+01:00` are not zones. */
export function isTimeZoneId(id: string): boolean {
	if (/^[+-]/.test(id)) return false;
	try {
		Temporal.Now.zonedDateTimeISO(id);
		return true;
	} catch {
		return false;
	}
}

/**
 * Resolves the instance zone from `TZ`, or the system default zone when `TZ` is unset or empty.
 * An invalid `TZ` throws: the process would otherwise silently run in UTC. With an empty `TZ`,
 * Node reports the system zone as `Etc/Unknown`; a system zone that is not a usable zone counts
 * as UTC.
 */
export function resolveInstanceZone(
	{
		tz,
		systemZone = () => Temporal.Now.timeZoneId(),
	}: { tz: string | undefined; systemZone?: () => string } = {
		tz: process.env.TZ,
	},
): InstanceZone {
	if (tz === undefined || tz.trim() === "") {
		const zone = systemZone();
		return { zone: isTimeZoneId(zone) ? zone : "UTC", source: "system" };
	}
	if (!isTimeZoneId(tz)) {
		throw new RangeError(
			`TZ must be an IANA time zone such as Europe/Berlin, got "${tz}"`,
		);
	}
	return { zone: tz, source: "TZ" };
}

/** What a time zone is asked for. Each reference is optional; an empty context asks for the instance zone. */
export type TimezoneContext = {
	protocol?: { id: string };
	meetingType?: { id: string };
	user?: { id: string };
};

/**
 * Asks for a zone per context (the `time.timezone` resolve hook, connected by the plugin runtime).
 * `undefined` means "no opinion": the instance zone is used.
 */
export type TimezoneResolver = {
	resolve: (
		ctx: TimezoneContext,
	) => string | undefined | Promise<string | undefined>;
	/** Called with a result that is not a valid IANA zone; that result is ignored. */
	onInvalid: (zone: string, ctx: TimezoneContext) => void;
};

let resolver: TimezoneResolver | undefined;

/**
 * Connects the resolver that `getTimezone()` asks first, or disconnects it with `undefined`.
 * Every instance registers the same resolver at startup, so this holds no per-instance state.
 */
export function setTimezoneResolver(next: TimezoneResolver | undefined): void {
	resolver = next;
}

/**
 * The only way to obtain a time zone: the resolver's answer when it gives a valid IANA zone,
 * otherwise the instance zone (`TZ`, or the system zone when `TZ` is unset).
 */
export async function getTimezone(ctx: TimezoneContext = {}): Promise<string> {
	if (resolver) {
		const zone = await resolver.resolve(ctx);
		if (zone !== undefined) {
			if (isTimeZoneId(zone)) return zone;
			resolver.onInvalid(zone, ctx);
		}
	}
	return resolveInstanceZone().zone;
}
