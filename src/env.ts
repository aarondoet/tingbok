import { defineEnvVars } from "@sveltejs/kit/env";
import * as v from "valibot";

export const variables = defineEnvVars({
	/** Overrides the version from package.json, e.g. with the image tag or git SHA. */
	APP_VERSION: {
		schema: v.optional(v.pipe(v.string(), v.trim(), v.nonEmpty())),
	},
});
