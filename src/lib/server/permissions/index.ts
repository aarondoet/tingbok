/*
 * The instance's permission policy: the registry (core's permissions, later also the enabled
 * plugins'), the cache of the types' access lists, and the policy for a request.
 */
import { Temporal } from "#lib/time/temporal.ts";
import type { Config } from "../config.ts";
import { type Bus, busIfStarted } from "../bus/index.ts";
import type { Database, Transaction } from "../db/client.ts";
import { db } from "../db/index.ts";
import { type Logger, logger } from "../log.ts";
import { fixturePermissionSets } from "../../../routes/(test)/test/permissions/fixture.ts";
import { corePermissions } from "./core.ts";
import { permissionCheck } from "./hook.ts";
import type { PermissionCheck } from "./types.ts";
import { buildOverview, type Overview } from "./overview.ts";
import { createPolicy, type Policy } from "./policy.ts";
import {
	buildRegistry,
	type PermissionRegistry,
	type PermissionSet,
	type RegistryWarning,
} from "@tingbok/plugin-sdk/runtime";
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
	/** The bus that tells the other instances; undefined where there is none (tests). */
	bus: Bus | undefined;
	/** The `permission.check` hook, which may deny after the rule (default: denies nothing). */
	check: PermissionCheck;
	/** Ends the subscriptions to the bus. */
	unsubscribe: () => void;
};

/** The `cache` topic that says the access lists changed. */
export const TYPE_ACCESS_TOPIC = "type-access";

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
		/** Default: the instance's bus, when it has started. */
		bus?: Bus;
		/** Default: `permissionCheck`, which denies nothing (the instance passes the hook engine's). */
		check?: PermissionCheck;
	} = {},
): void {
	const {
		database = db(),
		clock = () => Temporal.Now.instant(),
		log = logger,
		bus = busIfStarted(),
		check = permissionCheck,
	} = options;
	const typeAccess = createTypeAccessCache({
		load: () => loadTypeAccess(database),
		clock,
	});
	// A change made on any instance (this one too) drops the cached lists; so does a resync, because
	// a message may have been lost.
	const stops = bus && [
		bus.subscribe("cache", ({ payload }) => {
			if (payload === TYPE_ACCESS_TOPIC) typeAccess.invalidate();
		}),
		bus.onResync(() => typeAccess.invalidate()),
	];
	state = {
		registry: buildRegistry(
			[corePermissions, ...fixturePermissionSets()],
			logWarning(log),
		),
		typeAccess,
		adminGroup: config.auth.groups.adminGroup,
		log,
		bus,
		check,
		unsubscribe: () => stops?.forEach((stop) => stop()),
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
		[corePermissions, ...fixturePermissionSets(), ...plugins],
		logWarning(now.log),
	);
	return now.registry;
}

/**
 * The permissions overview (SPEC §7.5): the registry, the known groups (the snapshot table, the
 * admin group and the access lists) and the access lists, read from the database.
 */
export async function permissionsOverview(
	database: Database = db(),
): Promise<Overview> {
	const { registry, adminGroup } = current();
	const [groups, access] = await Promise.all([
		database.query.group.findMany({
			columns: { name: true, lastSeenAt: true },
		}),
		database.query.meetingTypeAccess.findMany({
			columns: { typeId: true, level: true, groupName: true },
		}),
	]);
	return buildOverview({ registry, groups, access, adminGroup });
}

/**
 * Drops the cached access lists: every write to `meeting_type_access` calls it in the writing
 * transaction. This instance drops them now; every instance, this one again, drops them when the
 * transaction commits, through the bus.
 */
export async function invalidateTypeAccess(tx: Transaction): Promise<void> {
	const { typeAccess, bus } = current();
	typeAccess.invalidate();
	await bus?.publish(tx, "cache", TYPE_ACCESS_TOPIC);
}

/** A policy over the current registry and access lists. */
export async function loadPolicy(): Promise<Policy> {
	const { registry, typeAccess, adminGroup, check } = current();
	return createPolicy({
		registry,
		types: await typeAccess.get(),
		adminGroup,
		check,
	});
}

/** Forgets the state (tests). */
export function stopPermissions(): void {
	state?.unsubscribe();
	state = undefined;
}
