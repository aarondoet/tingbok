/*
 * Properties of the policy over random registries (random rules and implication graphs), random
 * access lists and random actors: `can` and `filter` agree, a hook's deny never grants, higher
 * levels include lower ones, and holding a source yields everything it implies.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { I18nKey } from "#lib/i18n/runtime.ts";
import {
	anonymous,
	protocolRef,
	snapshot,
	system,
	token,
	typeAccess,
	typeRef,
	user,
} from "../../../../tests/helpers/permissions.ts";
import { filterAllows } from "./filter.ts";
import { createPolicy } from "./policy.ts";
import { buildRegistry, type PermissionSet } from "@tingbok/plugin-sdk/runtime";
import {
	type Actor,
	LEVELS,
	type PermissionCheck,
	type PermissionDef,
	type PermissionId,
	type Resource,
	type Rule,
	type TypeAccessSnapshot,
} from "./types.ts";

/** Fixed, so failures reproduce; raise `numRuns` locally to search further. */
const RUNS = { seed: 20261203, numRuns: 300 };

const label = (() => "label") as unknown as I18nKey;
const GROUPS = ["a", "b", "c", "d", "admin"];
const TYPE_IDS = ["t1", "t2", "t3"];

const level = fc.constantFrom(...LEVELS);

/** A permission's shape: its scope and a rule that fits it. */
const shape = fc.oneof(
	fc.record({
		scope: fc.constant("type" as const),
		rule: fc.oneof(
			level.map((value): Rule => ({ level: value })),
			fc.constant<Rule>({ admin: true }),
			fc.constant<Rule>({ authenticated: true }),
		),
	}),
	fc.record({
		scope: fc.constant("global" as const),
		rule: fc.oneof(
			level.map((value): Rule => ({ anyType: value })),
			fc.constant<Rule>({ admin: true }),
			fc.constant<Rule>({ authenticated: true }),
			fc.constant<Rule>({ anyone: true }),
		),
	}),
);

/**
 * A random registry: up to eight permissions, one of them `core:protocol.read` (type-scoped, so
 * anonymous visitors are covered), each implied by random earlier ones (acyclic, never
 * `type ⇒ global`).
 */
const registryArb = fc
	.tuple(
		fc.array(shape, { minLength: 1, maxLength: 8 }),
		fc.nat(),
		fc.array(fc.array(fc.nat(), { maxLength: 3 }), {
			minLength: 8,
			maxLength: 8,
		}),
		fc.array(level, { minLength: 1, maxLength: 1 }),
	)
	.map(([shapes, readAt, edges, [readLevel]]) => {
		const index = readAt % shapes.length;
		const ids = shapes.map((_, i): PermissionId =>
			i === index ? "core:protocol.read" : `builtin:x.p${i}`,
		);
		const defs: PermissionDef[] = shapes.map((value, i) => {
			const { scope, rule } =
				i === index
					? { scope: "type" as const, rule: { level: readLevel! } }
					: value;
			const impliedBy = [
				...new Set(
					edges[i]!.filter(() => i > 0)
						.map((n) => n % i)
						.filter((j) => !(shapeOf(j) === "type" && scope === "global"))
						.map((j) => ids[j]!),
				),
			];
			return { id: ids[i]!, scope, rule, label, impliedBy };
			function shapeOf(j: number) {
				return j === index ? "type" : shapes[j]!.scope;
			}
		});
		const sets: PermissionSet[] = [
			{
				owner: "core",
				permissions: defs.filter((d) => d.id.startsWith("core:")),
			},
			{
				owner: "builtin:x",
				permissions: defs.filter((d) => !d.id.startsWith("core:")),
			},
		];
		return { ids, registry: buildRegistry(sets) };
	});

const typesArb = fc
	.array(
		fc.record({
			lists: fc.record({
				public: fc.subarray(GROUPS.slice(0, 4)),
				internal: fc.subarray(GROUPS.slice(0, 4)),
				editorial: fc.subarray(GROUPS.slice(0, 4)),
				manage: fc.subarray(GROUPS.slice(0, 4)),
			}),
			anonymousRead: fc.boolean(),
		}),
		{ minLength: 1, maxLength: TYPE_IDS.length },
	)
	.map((types): TypeAccessSnapshot =>
		snapshot(
			Object.fromEntries(
				types.map((type, i) => [
					TYPE_IDS[i]!,
					typeAccess(type.lists, type.anonymousRead),
				]),
			),
		),
	);

function actorArb(ids: PermissionId[]): fc.Arbitrary<Actor> {
	return fc.oneof(
		fc.subarray(GROUPS).map((groups) => user(...groups)),
		fc
			.tuple(fc.subarray(GROUPS), fc.subarray(ids))
			.map(([groups, scopes]) => token(groups, scopes)),
		fc.constant(system),
		fc.constant(anonymous),
	);
}

/** Every resource worth checking: each type, plus a draft and a published protocol of each. */
const RESOURCES: Resource[] = TYPE_IDS.flatMap((id) => [
	typeRef(id),
	protocolRef(id),
	protocolRef(id, true),
]);

const world = registryArb.chain(({ ids, registry }) =>
	fc.record({
		ids: fc.constant(ids),
		registry: fc.constant(registry),
		types: typesArb,
		actor: actorArb(ids),
		denied: fc.subarray(ids),
	}),
);

describe("the policy over random registries", () => {
	it("can and filter agree on every row, implied grants included", () => {
		fc.assert(
			fc.property(world, ({ ids, registry, types, actor }) => {
				const policy = createPolicy({ registry, types, adminGroup: "admin" });
				for (const id of ids) {
					const filter = policy.filter(actor, id);
					if (registry.get(id)!.scope === "global") {
						expect(policy.can(actor, id), id).toBe(filter.kind === "all");
						continue;
					}
					for (const resource of RESOURCES.filter((r) =>
						types.has(r.kind === "type" ? r.id : r.typeId),
					)) {
						expect(policy.can(actor, id, resource), id).toBe(
							filterAllows(filter, resource),
						);
					}
				}
			}),
			RUNS,
		);
	});

	it("a hook's deny never grants anything", () => {
		fc.assert(
			fc.property(world, ({ ids, registry, types, actor, denied }) => {
				const plain = createPolicy({ registry, types, adminGroup: "admin" });
				const check: PermissionCheck = (_actor, permission) =>
					!denied.includes(permission);
				const hooked = createPolicy({
					registry,
					types,
					adminGroup: "admin",
					check,
				});
				for (const id of ids) {
					for (const resource of [undefined, ...RESOURCES]) {
						const granted = hooked.can(actor, id, resource);
						if (granted) expect(plain.can(actor, id, resource)).toBe(true);
						if (denied.includes(id)) expect(granted).toBe(false);
					}
				}
			}),
			RUNS,
		);
	});

	it("higher levels include lower ones", () => {
		fc.assert(
			fc.property(
				registryArb,
				fc.boolean(),
				({ ids, registry }, anonymousRead) => {
					// One group per level on t1.
					const types = snapshot({
						t1: typeAccess(
							{
								public: ["a"],
								internal: ["b"],
								editorial: ["c"],
								manage: ["d"],
							},
							anonymousRead,
						),
					});
					const policy = createPolicy({ registry, types, adminGroup: "admin" });
					const ladder = [user(), user("a"), user("b"), user("c"), user("d")];
					for (const id of ids) {
						for (const resource of [undefined, ...RESOURCES]) {
							const held = ladder.map((actor) =>
								policy.can(actor, id, resource),
							);
							for (let i = 1; i < held.length; i++) {
								if (held[i - 1]) expect(held[i]).toBe(true);
							}
							expect(policy.can(user("admin"), id, resource)).toBe(
								policy.can(system, id, resource),
							);
						}
					}
				},
			),
			RUNS,
		);
	});

	it("holding a source always yields its closure", () => {
		fc.assert(
			fc.property(world, ({ ids, registry, types, actor }) => {
				const policy = createPolicy({ registry, types, adminGroup: "admin" });
				// Anonymous visitors and tokens are capped after implications; their own tests cover them.
				if (actor.kind === "anonymous" || actor.kind === "token") return;
				// A type missing from the snapshot is a missing resource, denied whatever is held.
				const known = RESOURCES.filter((r) =>
					types.has(r.kind === "type" ? r.id : r.typeId),
				);
				for (const id of ids) {
					const permission = registry.get(id)!;
					const targets =
						permission.scope === "global" ? [undefined, ...known] : known;
					for (const resource of targets) {
						const held =
							permission.scope === "global"
								? policy.can(actor, id)
								: policy.can(actor, id, resource);
						if (!held) continue;
						for (const implied of permission.implies) {
							const scope = registry.get(implied)!.scope;
							if (scope === "type" && resource === undefined) continue;
							expect(policy.can(actor, implied, resource), implied).toBe(true);
						}
					}
				}
			}),
			RUNS,
		);
	});
});
