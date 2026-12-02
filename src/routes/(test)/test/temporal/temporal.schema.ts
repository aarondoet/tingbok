import * as v from "valibot";
import {
	vDuration,
	vInstant,
	vPlainDate,
	vPlainDateTime,
} from "#lib/time/valibot.ts";

export const TemporalEcho = v.object({
	instant: vInstant(),
	plainDate: vPlainDate(),
	plainDateTime: vPlainDateTime(),
	duration: vDuration(),
});
