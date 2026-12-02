/**
 * A clock for deterministic tests. Code under test takes its current instant from an injected
 * clock (`() => Temporal.Instant`) instead of `Temporal.Now`, and tests pass `clock.now`.
 */
import { Temporal } from "#lib/time/temporal.ts";

export class FakeClock {
	#instant: Temporal.Instant;

	constructor(start: Temporal.Instant | string = "2026-01-05T09:00:00Z") {
		this.#instant =
			typeof start === "string" ? Temporal.Instant.from(start) : start;
	}

	/** The current fake instant; bound, so it can be passed around as `clock.now`. */
	now = (): Temporal.Instant => this.#instant;

	/** Moves the clock forward (a negative duration is rejected: time does not run backwards). */
	advance(duration: Temporal.DurationLike | string): Temporal.Instant {
		const next = this.#instant.add(duration);
		if (Temporal.Instant.compare(next, this.#instant) < 0) {
			throw new RangeError(
				"FakeClock.advance: the duration must not be negative",
			);
		}
		this.#instant = next;
		return next;
	}

	/** Jumps to an instant, e.g. just before a deadline. */
	set(instant: Temporal.Instant | string): void {
		this.#instant =
			typeof instant === "string" ? Temporal.Instant.from(instant) : instant;
	}

	/** The current instant as a wall-clock time in a zone, for assertions on local times. */
	zoned(timeZone: string): Temporal.ZonedDateTime {
		return this.#instant.toZonedDateTimeISO(timeZone);
	}
}
