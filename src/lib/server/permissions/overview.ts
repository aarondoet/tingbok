/*
 * The permissions overview (SPEC §7.5, §10.1): every registered permission with its rule, its
 * direct and effective implications and where it is checked, the implications that could not be
 * resolved, and the known groups with where each one is used. Read-only; built from the registry
 * and the groups, so it is the same on every instance.
 */
import { m } from "#lib/i18n/generated/messages.js";
import type { Temporal } from "#lib/time/temporal.ts";
import type {
	PermissionRegistry,
	RegisteredPermission,
} from "@tingbok/plugin-sdk/runtime";
import type { Level, Rule } from "./types.ts";

/** A permission, as the overview shows it. */
export type OverviewPermission = {
	id: string;
	/** `core`, or the plugin that declared it. */
	owner: string;
	label: string;
	scope: string;
	rule: string;
	/** The permissions that imply this one: directly, and in total (transitively). */
	impliedBy: { direct: string[]; effective: string[] };
	/** The permissions this one implies: directly, and in total (transitively). */
	implies: { direct: string[]; effective: string[] };
	/** The repository paths of the routes and remote functions that check it. */
	uses: string[];
};

/** A group the instance knows, with where it is used. */
export type OverviewGroup = {
	name: string;
	/** When a sign-in last sent the group; absent for groups only named in configuration or lists. */
	lastSeenAt: Temporal.Instant | undefined;
	/** Where the group grants access, as text: the admin group, and each access list that names it. */
	uses: string[];
};

export type Overview = {
	permissions: OverviewPermission[];
	/** Implications that name an unregistered source (they grant nothing), as messages. */
	warnings: string[];
	groups: OverviewGroup[];
};

/** A rule, as a message. */
export function ruleText(rule: Rule): string {
	if ("admin" in rule) return m.permission_rule_admin();
	if ("authenticated" in rule) return m.permission_rule_authenticated();
	if ("anyone" in rule) return m.permission_rule_anyone();
	if ("level" in rule) {
		return m.permission_rule_level({ level: levelText(rule.level) });
	}
	return m.permission_rule_any_type({ level: levelText(rule.anyType) });
}

/** A level's name, as a message. */
export function levelText(level: Level): string {
	switch (level) {
		case "public":
			return m.access_level_public();
		case "internal":
			return m.access_level_internal();
		case "editorial":
			return m.access_level_editorial();
		case "manage":
			return m.access_level_manage();
	}
}

function permissionOf(
	permission: RegisteredPermission,
	registry: PermissionRegistry,
): OverviewPermission {
	const implies = registry
		.all()
		.filter((other) => other.impliedBy.includes(permission.id))
		.map((other) => other.id)
		.sort();
	return {
		id: permission.id,
		owner: permission.owner,
		label: permission.label(),
		scope:
			permission.scope === "global"
				? m.permissions_overview_scope_global()
				: m.permissions_overview_scope_type(),
		rule: ruleText(permission.rule),
		impliedBy: {
			direct: [...permission.impliedBy].sort(),
			effective: [...permission.sources].sort(),
		},
		implies: {
			direct: implies,
			effective: [...permission.implies].sort(),
		},
		uses: [...permission.uses],
	};
}

/** One access list entry: a group on a type's list. */
export type AccessEntry = { typeId: string; level: Level; groupName: string };

/** One group the sign-in snapshots know, with the time a sign-in last sent it. */
export type KnownGroup = { name: string; lastSeenAt: Temporal.Instant };

/**
 * Builds the overview. The known groups are the union of the snapshot's groups, the admin group
 * and every group named in an access list, sorted by name.
 */
export function buildOverview({
	registry,
	groups,
	access,
	adminGroup,
}: {
	registry: PermissionRegistry;
	groups: readonly KnownGroup[];
	access: readonly AccessEntry[];
	adminGroup: string;
}): Overview {
	const permissions = registry
		.all()
		.map((permission) => permissionOf(permission, registry))
		.sort((a, b) => a.id.localeCompare(b.id));

	const known = new Map<
		string,
		{
			name: string;
			lastSeenAt?: Temporal.Instant;
			uses: { order: string; text: string }[];
		}
	>();
	const entry = (name: string) => {
		let group = known.get(name);
		if (!group) {
			group = { name, uses: [] };
			known.set(name, group);
		}
		return group;
	};
	for (const { name, lastSeenAt } of groups)
		entry(name).lastSeenAt = lastSeenAt;
	entry(adminGroup).uses.push({
		order: "",
		text: m.permissions_overview_group_admin(),
	});
	for (const { typeId, level, groupName } of access) {
		entry(groupName).uses.push({
			order: `${typeId}\u0000${level}`,
			text: m.permissions_overview_group_list({
				type: typeId,
				level: levelText(level),
			}),
		});
	}

	return {
		permissions,
		warnings: registry.warnings.map(({ owner, target, source }) =>
			m.permissions_overview_warning({ owner, target, source }),
		),
		groups: [...known.values()]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((group) => ({
				name: group.name,
				lastSeenAt: group.lastSeenAt,
				uses: group.uses
					.sort((a, b) => a.order.localeCompare(b.order))
					.map((use) => use.text),
			})),
	};
}
