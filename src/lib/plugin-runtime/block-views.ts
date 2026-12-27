/** The block views of this instance: the loaders its running plugins defined, run for whoever reads the page. */
import type { BlockViewDeps } from "../server/protocols/block-views.ts";
import { logger } from "../server/log.ts";
import { acting } from "./acting.ts";
import { registrations } from "./instance.ts";

export function liveBlockViewDeps(): BlockViewDeps {
	return {
		view: (plugin, lang) => registrations.view(plugin, lang),
		run: (actor, fn) => acting.run(actor, fn),
		warn: (details) =>
			logger.warn(details, "A plugin's blocks are shown without their view"),
	};
}
