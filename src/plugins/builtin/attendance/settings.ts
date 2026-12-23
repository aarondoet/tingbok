import * as v from "valibot";

const count = (max: number) =>
	v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(max));

/**
 * A meeting type's settings: the expected members (a people group whose active members form the
 * checklist and whose membership weights are the vote weights), the proxies one attendee may hold, and the
 * quorum the panel shows. A quorum's fraction needs both numbers; without `min` and a fraction there is none.
 */
export const typeSettings = v.object({
	expectedGroup: v.pipe(
		v.optional(v.string()),
		v.metadata({ widget: "people-group" }),
		v.title("plugin_builtin_attendance_setting_expected_group"),
	),
	maxProxies: v.pipe(
		v.optional(count(100)),
		v.title("plugin_builtin_attendance_setting_max_proxies"),
		v.description("plugin_builtin_attendance_setting_max_proxies_hint"),
	),
	quorum: v.pipe(
		v.optional(
			v.object({
				min: v.pipe(
					v.optional(count(100_000)),
					v.title("plugin_builtin_attendance_setting_quorum_min"),
				),
				num: v.pipe(
					v.optional(count(100_000)),
					v.title("plugin_builtin_attendance_setting_quorum_num"),
				),
				den: v.pipe(
					v.optional(
						v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000)),
					),
					v.title("plugin_builtin_attendance_setting_quorum_den"),
				),
				strict: v.pipe(
					v.optional(v.boolean()),
					v.title("plugin_builtin_attendance_setting_quorum_strict"),
				),
				weighted: v.pipe(
					v.optional(v.boolean()),
					v.title("plugin_builtin_attendance_setting_quorum_weighted"),
				),
			}),
		),
		v.title("plugin_builtin_attendance_setting_quorum"),
		v.description("plugin_builtin_attendance_setting_quorum_hint"),
	),
});
