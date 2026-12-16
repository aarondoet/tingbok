/*
 * The instance's settings store, wired to the instance's database, bus, outbox and encryption key.
 * It is created on first use, after startup has validated the configuration.
 */
import { bus, cached } from "../server/bus/index.ts";
import type { Transaction } from "../server/db/client.ts";
import { db } from "../server/db/index.ts";
import { emit } from "../server/outbox/index.ts";
import { config } from "../server/startup.ts";
import { hookEngine } from "./instance.ts";
import { createSettings } from "./settings.ts";

type Store = ReturnType<typeof createSettings>;

let store: Store | undefined;

/** Publishes a settings change on the `cache` channel, delivered only if the transaction commits. */
export function publishCache(tx: Transaction, topic: string): Promise<void> {
	return bus().publish(tx, "cache", topic);
}

/** The instance's settings store (ADR 0037). */
export function settingsStore(): Store {
	store ??= createSettings({
		// A getter: the pool is read when used, not when the store is created.
		get database() {
			return db();
		},
		key: config().settingsEncryptionKey.reveal(),
		cache: { cached },
		publish: publishCache,
		emit,
		fire: (tx, payload) =>
			hookEngine.core.run("settings.changed", payload, { tx }),
	});
	return store;
}
