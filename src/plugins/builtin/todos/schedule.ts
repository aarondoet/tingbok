/*
 * When reminders are due. Pure: the reminders of a todo are wall-clock days and a send time in the zone of its
 * protocol; a one-off reminder is a wall-clock time, or an offset from the instant the protocol became a draft.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { RELATIVE_REMINDER } from "./block.ts";

/** The reminder settings that apply to one todo. */
export interface ReminderSettings {
	enabled: boolean;
	offsetsDays: readonly number[];
	afterCreatedDays: readonly number[];
	/** Days between reminders of an overdue todo; null sends none. */
	overdueRepeatDays: number | null;
	/** `HH:mm`. */
	sendTime: string;
}

/** What a meeting type overrides; an absent field is the instance's. */
export type ReminderOverride = Partial<Omit<ReminderSettings, "sendTime">>;

export function effectiveSettings(
	global: ReminderSettings,
	type: ReminderOverride | undefined,
): ReminderSettings {
	const own = Object.fromEntries(
		Object.entries(type ?? {}).filter(([, value]) => value !== undefined),
	);
	return { ...global, ...own };
}

/** A reminder of a todo, as the log names it. */
export interface DueReminder {
	/** The due date, or the creation date for a reminder after creation. */
	anchor: string;
	/** `due-<days before>`, `overdue+<days after>` or `created+<days>`. */
	kind: string;
}

/** A scheduled instant older than this when first seen is skipped, so switching reminders on mails no backlog. */
export const CATCH_UP_HOURS = 48;

/** The instant of a day at the send time, in a zone. */
function at(
	day: Temporal.PlainDate,
	sendTime: string,
	timeZone: string,
): Temporal.Instant {
	return day
		.toZonedDateTime({
			timeZone,
			plainTime: Temporal.PlainTime.from(sendTime),
		})
		.toInstant();
}

/** The scheduled reminders of a todo that are due now. */
export function dueReminders(
	todo: { due: string | null; createdOn: string },
	settings: ReminderSettings,
	timeZone: string,
	now: Temporal.Instant,
): DueReminder[] {
	const since = now.subtract({ hours: CATCH_UP_HOURS });
	const isDue = (day: Temporal.PlainDate) => {
		const instant = at(day, settings.sendTime, timeZone);
		return (
			Temporal.Instant.compare(instant, now) <= 0 &&
			Temporal.Instant.compare(instant, since) >= 0
		);
	};
	const found: DueReminder[] = [];
	const add = (anchor: string, kind: string, day: Temporal.PlainDate) => {
		if (isDue(day)) found.push({ anchor, kind });
	};
	const created = Temporal.PlainDate.from(todo.createdOn);
	for (const days of settings.afterCreatedDays) {
		add(todo.createdOn, `created+${days}`, created.add({ days }));
	}
	if (todo.due === null) return found;
	const due = Temporal.PlainDate.from(todo.due);
	for (const days of settings.offsetsDays) {
		add(todo.due, `due-${days}`, due.subtract({ days }));
	}
	const repeat = settings.overdueRepeatDays;
	if (repeat !== null) {
		const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
		const overdue = due.until(today, { largestUnit: "days" }).days;
		// The latest repeat that may have passed: today's counts only from the send time on.
		for (let count = Math.floor(overdue / repeat); count >= 1; count -= 1) {
			const days = count * repeat;
			const day = due.add({ days });
			if (
				Temporal.Instant.compare(at(day, settings.sendTime, timeZone), now) > 0
			) {
				continue;
			}
			add(todo.due, `overdue+${days}`, day);
			break;
		}
	}
	return found;
}

/**
 * The instant of a one-off reminder. A date alone is at the send time; a relative value counts from the instant
 * the protocol became a draft, minutes and hours exactly, days and weeks on the calendar. Undefined for a
 * relative value of a protocol that never was a draft.
 */
export function reminderInstant(
	remind: string,
	options: {
		draftedAt: string | null;
		timeZone: string;
		sendTime: string;
	},
): Temporal.Instant | undefined {
	const { draftedAt, timeZone, sendTime } = options;
	const relative = RELATIVE_REMINDER.exec(remind);
	if (relative === null) {
		const [day, time = sendTime] = remind.split(/[ T]/);
		return at(Temporal.PlainDate.from(day!), time, timeZone);
	}
	if (draftedAt === null) return undefined;
	const count = Number(relative[1]);
	const start = Temporal.Instant.from(draftedAt);
	switch (relative[2]) {
		case "m":
			return start.add({ minutes: count });
		case "h":
			return start.add({ hours: count });
		default:
			return start
				.toZonedDateTimeISO(timeZone)
				.add(relative[2] === "d" ? { days: count } : { weeks: count })
				.toInstant();
	}
}
