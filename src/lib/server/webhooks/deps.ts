/*
 * The webhook services' dependencies from the instance: the settings key that seals the secrets, the
 * private-target switch, and the queue that runs the deliveries. Read when a request needs them, after
 * startup has validated the configuration.
 */
import { config } from "../startup.ts";
import { jobs } from "../jobs/index.ts";

/** The instance's webhook dependencies. */
export function webhookDeps() {
	const settings = config();
	return {
		settingsKey: settings.settingsEncryptionKey.reveal(),
		allowPrivate: settings.webhooks.allowPrivate,
		jobs: jobs(),
	};
}
