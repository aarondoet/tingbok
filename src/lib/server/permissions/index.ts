/*
 * The instance's permission policy: the registry (core's permissions, later also the enabled
 * plugins'), the cache of the types' access lists, and the policy for a request.
 */
import { Temporal } from "#lib/time/temporal.ts";
import type { Config } from "../config.ts";
import type { Database } from "../db/client.ts";
import { db } from "../db/index.ts";
import { type Logger, logger } from "../log.ts";
import { corePermissions } from "./core.ts";
import { permissionCheck } from "./hook.ts";
import { createPolicy, type Policy } from "./policy.ts";
import {
	buildRegistry,
	type PermissionRegistry,
	type PermissionSet,
	type RegistryWarning,
} from "./registry.ts";
import {
	createTypeAccessCache,
	loadTypeAccess,
	type TypeAccessCache,
} from "./type-access.ts";

export type { Policy } from "./policy.ts";
export type * from "./types.ts";

type State = {
	registry: PermissionRegistry;
	typeAccess: TypeAccessCache;
	adminGroup: string;
	log: Pick<Logger, "warn">;
};

let state: State | undefined;

function logWarning(log: Pick<Logger, "warn">) {
	return ({ owner, target, source }: RegistryWarning): void => {
		log.warn(
			{ owner, target, source },
			"A permission implication names a source that is not registered; it grants nothing",
		);
	};
}

/**
 * Builds the registry from core's permissions (a cycle or a `type ⇒ global` implication fails
 * startup) and sets up the access-list cache. Runs after the database has started.
 */
export function startPermissions(
	config: Pick<Config, "auth">,
	options: {
		database?: Database;
		clock?: () => Temporal.Instant;
		log?: Pick<Logger, "warn">;
	} = {},
): void {
	const {
		database = db(),
		clock = () => Temporal.Now.instant(),
		log = logger,
	} = options;
	state = {
		registry: buildRegistry([corePermissions], logWarning(log)),
		typeAccess: createTypeAccessCache({
			load: () => loadTypeAccess(database),
			clock,
		}),
		adminGroup: config.auth.groups.adminGroup,
		log,
	};
}

function current(): State {
	if (!state)
		throw new Error("Permissions were used before startPermissions()");
	return state;
}

/** The current permission registry. */
export function permissionRegistry(): PermissionRegistry {
	return current().registry;
}

/**
 * Rebuilds the registry with the given enabled plugins' permissions (when a plugin is enabled or
 * disabled). Throws a `PermissionRegistryError` naming the fault and keeps the previous registry.
 */
export function rebuildPermissionRegistry(
	plugins: readonly PermissionSet[],
): PermissionRegistry {
	const now = current();
	now.registry = buildRegistry(
		[corePermissions, ...plugins],
		logWarning(now.log),
	);
	return now.registry;
}

/** Drops the cached access lists: every write to `meeting_type_access` calls it. */
export function invalidateTypeAccess(): void {
	current().typeAccess.invalidate();
}

/** A policy over the current registry and access lists. */
export async function loadPolicy(): Promise<Policy> {
	const { registry, typeAccess, adminGroup } = current();
	return createPolicy({
		registry,
		types: await typeAccess.get(),
		adminGroup,
		check: permissionCheck,
	});
}

/** Forgets the state (tests). */
export function stopPermissions(): void {
	state = undefined;
}
