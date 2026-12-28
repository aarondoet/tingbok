/// <reference lib="esnext.temporal" preserve="true" />
/**
 * The one `Temporal` accessor shared by core, the SDK's components and plugins: the runtime's
 * native `Temporal` when present, otherwise `temporal-polyfill` (a peer dependency).
 *
 * ```ts
 * import { Temporal } from "@tingbok/plugin-sdk/time";
 * const due: Temporal.PlainDate = Temporal.PlainDate.from("2026-12-24");
 * ```
 *
 * The reference above brings TypeScript's own Temporal types into a plugin's project, whatever `lib` it has set.
 * Without them, every date in the SDK's types would be `any` there.
 */
import { loadPolyfill, pickTemporal } from "./pick.ts";

const TemporalValue = await pickTemporal(
	globalThis.Temporal as typeof globalThis.Temporal | undefined,
	loadPolyfill,
);

export { TemporalValue as Temporal };

/** The Temporal types, so `Temporal.PlainDate` works as a type next to the imported value. */
// eslint-disable-next-line @typescript-eslint/no-namespace
export declare namespace TemporalValue {
	export type Instant = globalThis.Temporal.Instant;
	export type ZonedDateTime = globalThis.Temporal.ZonedDateTime;
	export type PlainDate = globalThis.Temporal.PlainDate;
	export type PlainTime = globalThis.Temporal.PlainTime;
	export type PlainDateTime = globalThis.Temporal.PlainDateTime;
	export type PlainYearMonth = globalThis.Temporal.PlainYearMonth;
	export type PlainMonthDay = globalThis.Temporal.PlainMonthDay;
	export type Duration = globalThis.Temporal.Duration;
	export type DurationLike = globalThis.Temporal.DurationLike;
}
