import { Temporal } from "@tingbok/plugin-sdk/time";
import { customType } from "drizzle-orm/pg-core";

/** `timestamp with time zone` as `Temporal.Instant` (the connection's session time zone is UTC). */
export const instantTz = customType<{
	data: Temporal.Instant;
	driverData: string;
}>({
	dataType: () => "timestamp with time zone",
	toDriver: (value) => value.toString({ smallestUnit: "microsecond" }),
	fromDriver: (value) => Temporal.Instant.from(value),
});
