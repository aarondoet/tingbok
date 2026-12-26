/**
 * The instance's authentication: created at startup from the configuration and the pool, then
 * used by the request handle and the sign-in and sign-out routes.
 */
import type { Config } from "../config.ts";
import { db } from "../db/index.ts";
import { type Auth, createAuth } from "./auth.ts";
import { hookLoginGate } from "./events.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";

export type { Auth } from "./auth.ts";

let current: Auth | undefined;

/** Creates the instance's authentication (after the database has started). */
export function startAuth(config: Config): void {
	current = createAuth({
		config,
		db: db(),
		refuseLogin: hookLoginGate(hookEngine.core),
	});
}

/** The instance's authentication. */
export function auth(): Auth {
	if (!current) throw new Error("Authentication was used before startAuth()");
	return current;
}

/** Replaces the instance's authentication (tests). */
export function setAuth(value: Auth | undefined): void {
	current = value;
}
