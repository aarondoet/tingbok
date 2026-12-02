/**
 * The instance time zone. This module is the only place that reads `process.env.TZ`; the rest of
 * the app obtains zones through it.
 */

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
