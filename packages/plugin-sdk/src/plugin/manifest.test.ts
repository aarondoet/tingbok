import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { I18nKey } from "../i18n/types.ts";
import { ManifestValidationError } from "./errors.ts";
import {
	type PluginManifest,
	manifestIssues,
	validateManifest,
} from "./manifest.ts";
import { definePlugin } from "./define.ts";
import { outboundAllowList } from "../outbound/allow-list.ts";
import type { PermissionDef } from "./permissions.ts";

const label = (key: string) =>
	Object.assign(() => key, { key, parts: () => [key] }) as unknown as I18nKey;

const base = (): PluginManifest => ({
	id: "myorg:budget",
	version: "1.4.0",
	apiVersion: "^1.0.0",
	title: label("plugin_myorg_budget_title"),
	description: label("plugin_myorg_budget_description"),
});

const permission = (patch: Partial<PermissionDef> = {}): PermissionDef => ({
	id: "myorg:budget.edit",
	scope: "global",
	label: label("edit"),
	...patch,
});

const codes = (manifest: PluginManifest) =>
	manifestIssues(manifest).map((issue) => [issue.code, issue.path]);

describe("manifest validation", () => {
	it("accepts a complete valid manifest", () => {
		const manifest: PluginManifest = {
			...base(),
			version: "1.4.0-rc.1",
			dependencies: {
				required: { "builtin:calendar": "^1.3.4 || ^2.0.0" },
				optional: { "builtin:todos": "*" },
				recommended: { "myorg:extra": "~1.2" },
			},
			permissions: [
				permission(),
				permission({
					id: "myorg:budget.read-all",
					scope: "type",
					rule: { level: "internal" },
					impliedBy: ["core:protocol.read", "myorg:budget.edit"],
				}),
			],
			hookPoints: [{ name: "budget.exceeded", modes: ["after"] }],
		};
		expect(manifestIssues(manifest)).toEqual([]);
		expect(validateManifest(manifest)).toBe(manifest);
	});

	it("rejects an invalid id", () => {
		expect(codes({ ...base(), id: "Budget" as never })).toEqual([
			["invalid-id", "id"],
		]);
	});

	it("rejects an invalid version and an invalid apiVersion as typed errors", () => {
		expect(codes({ ...base(), version: "1.4" })).toEqual([
			["invalid-version", "version"],
		]);
		expect(codes({ ...base(), apiVersion: "latest!" })).toEqual([
			["invalid-range", "apiVersion"],
		]);
		try {
			validateManifest({ ...base(), version: "v1" });
			expect.unreachable();
		} catch (error) {
			expect(error).toBeInstanceOf(ManifestValidationError);
			const typed = error as ManifestValidationError;
			expect(typed.issues[0]?.code).toBe("invalid-version");
			expect(typed.message).toContain("Invalid manifest of myorg:budget");
			expect(typed.message).toContain(
				'version: "v1" is not a SemVer 2.0 version',
			);
		}
	});

	it("accepts the dataset accesses and rejects any other", () => {
		for (const datasetAccess of ["read", "purge"] as const) {
			expect(manifestIssues({ ...base(), datasetAccess })).toEqual([]);
		}
		expect(
			manifestIssues({ ...base(), datasetAccess: "write" as never }),
		).toMatchObject([{ code: "invalid-field", path: "datasetAccess" }]);
	});

	it("accepts a list of protocol accesses and rejects anything else", () => {
		expect(
			manifestIssues({
				...base(),
				protocolAccess: ["edit", "create", "lifecycle", "attachments"],
			}),
		).toEqual([]);
		for (const protocolAccess of ["edit", ["edit", "delete"]]) {
			expect(
				manifestIssues({ ...base(), protocolAccess: protocolAccess as never }),
			).toMatchObject([{ code: "invalid-field", path: "protocolAccess" }]);
		}
	});

	it("rejects titles that are not message references", () => {
		expect(
			codes({
				...base(),
				title: "Budget" as never,
				description: undefined as never,
			}),
		).toEqual([
			["invalid-field", "title"],
			["invalid-field", "description"],
		]);
	});

	it("checks dependency ids, ranges, self and duplicates", () => {
		expect(
			codes({
				...base(),
				dependencies: {
					required: {
						nope: "^1",
						"myorg:budget": "^1",
						"builtin:a": "bad range",
					} as never,
					optional: { "builtin:a": "*" },
				},
			}),
		).toEqual([
			["invalid-id", "dependencies.required.nope"],
			["invalid-id", "dependencies.required.myorg:budget"],
			["invalid-range", "dependencies.required.builtin:a"],
			["duplicate", "dependencies.optional.builtin:a"],
		]);
	});

	it("rejects a permission id outside the plugin's namespace", () => {
		for (const id of [
			"core:protocol.read",
			"myorg:other.edit",
			"myorg:budget",
			"myorg:budget.",
		]) {
			expect(
				codes({ ...base(), permissions: [permission({ id: id as never })] }),
			).toEqual([["invalid-permission", "permissions[0].id"]]);
		}
	});

	it("allows impliedBy on its own permission from any source", () => {
		expect(
			manifestIssues({
				...base(),
				permissions: [
					permission({ impliedBy: ["core:protocol.edit", "other:x.y"] }),
				],
			}),
		).toEqual([]);
	});

	it("checks that the rule fits the scope and that ids are unique", () => {
		expect(
			codes({
				...base(),
				permissions: [
					permission({ rule: { level: "manage" } }),
					permission({
						id: "myorg:budget.b",
						scope: "type",
						rule: { anyone: true },
					}),
					permission({
						id: "myorg:budget.c",
						scope: "type",
						rule: { anyType: "internal" },
					}),
					permission({ id: "myorg:budget.d", rule: { admin: true } }),
					permission({ id: "myorg:budget.d", rule: { authenticated: true } }),
				],
			}),
		).toEqual([
			["invalid-permission", "permissions[0].rule"],
			["invalid-permission", "permissions[1].rule"],
			["invalid-permission", "permissions[2].rule"],
			["duplicate", "permissions[4].id"],
		]);
	});

	it("checks hook point names and duplicates", () => {
		expect(
			codes({
				...base(),
				hookPoints: [
					{ name: "Bad Name" },
					{ name: "ok.point" },
					{ name: "ok.point" },
				],
			}),
		).toEqual([
			["invalid-hook-point", "hookPoints[0].name"],
			["duplicate", "hookPoints[2].name"],
		]);
	});

	it("checks the names of slots and components, and duplicates", () => {
		expect(
			codes({
				...base(),
				slots: [
					{ name: "EntryActions" },
					{ name: "entry.actions" },
					{ name: "entry.actions" },
				],
				components: [
					{ name: "entry-row" },
					{ name: "EntryRow" },
					{ name: "EntryRow" },
				],
			}),
		).toEqual([
			["invalid-slot", "slots[0].name"],
			["duplicate", "slots[2].name"],
			["invalid-component", "components[0].name"],
			["duplicate", "components[2].name"],
		]);
	});

	it.each([
		["ruleActions", "invalid-rule-action"],
		["ruleTriggers", "invalid-rule-trigger"],
	])(
		"checks %s: the namespace, labels, schemas and duplicates",
		(field, code) => {
			const part = (patch: Record<string, unknown> = {}) => ({
				id: "myorg:budget/approve",
				label: label("approve"),
				config: v.object({}),
				...patch,
			});
			expect(
				codes({
					...base(),
					[field]: [
						part({ id: "other/approve" }),
						part({ id: "myorg:budget/Bad" }),
						part({ id: "myorg:budget/b", label: "not a message" }),
						part({ id: "myorg:budget/c", config: { kind: "validation" } }),
						part({ id: "myorg:budget/d" }),
						part({ id: "myorg:budget/d" }),
					],
				} as unknown as PluginManifest),
			).toEqual([
				[code, `${field}[0].id`],
				[code, `${field}[1].id`],
				["invalid-field", `${field}[2].label`],
				["invalid-field", `${field}[3].config`],
				["duplicate", `${field}[5].id`],
			]);
			expect(codes({ ...base(), [field]: [part()] } as PluginManifest)).toEqual(
				[],
			);
		},
	);
});

describe("the preview and the test of a rule action", () => {
	it("name an action of the plugin", () => {
		const action = (patch: Record<string, unknown>) =>
			codes({
				...base(),
				ruleActions: [
					{
						id: "myorg:budget/approve",
						label: label("approve"),
						config: v.object({}),
						...patch,
					},
				],
			} as unknown as PluginManifest);
		expect(action({ preview: "previewApproval", test: "tryApproval" })).toEqual(
			[],
		);
		expect(action({ preview: "", test: 3 })).toEqual([
			["invalid-field", "ruleActions[0].preview"],
			["invalid-field", "ruleActions[0].test"],
		]);
	});
});

describe("definePlugin", () => {
	it("returns a valid manifest and throws for an invalid one", () => {
		const manifest = base();
		expect(definePlugin(manifest)).toBe(manifest);
		expect(() => definePlugin({ ...manifest, version: "x" })).toThrow(
			ManifestValidationError,
		);
	});

	it("types the settings schemas by scope", () => {
		const manifest = definePlugin({
			...base(),
			settings: { global: v.object({ limit: v.number() }) },
		});
		expectTypeOf(manifest.settings?.global).not.toBeNever();
		const neverCalled = () => {
			definePlugin({
				...base(),
				// @ts-expect-error: dependency values are version ranges, not numbers
				dependencies: { required: { "a:b": 1 } },
			});
			definePlugin({
				...base(),
				// @ts-expect-error: a plugin id needs a namespace
				dependencies: { required: { calendar: "*" } },
			});
		};
		expect(neverCalled).toBeTypeOf("function");
	});
});

describe("manifest environment variables", () => {
	it("accepts schemas for env and secrets, and one outbound allow-list at most", () => {
		expect(
			codes({
				...base(),
				env: {
					MYORG_BUDGET_LABEL: v.optional(v.string()),
					MYORG_BUDGET_LIMIT: v.pipe(
						v.string(),
						v.transform(Number),
						v.integer(),
					),
					MYORG_BUDGET_ALLOW_PRIVATE: outboundAllowList,
				},
				secrets: { MYORG_BUDGET_TOKEN: v.pipe(v.string(), v.minLength(20)) },
			}),
		).toEqual([]);
	});

	it("refuses a name that is not upper case or that ends in _FILE", () => {
		expect(
			codes({
				...base(),
				env: { myorg_budget: v.string(), MYORG_BUDGET_FILE: v.string() },
			}),
		).toEqual([
			["invalid-env", "env.myorg_budget"],
			["invalid-env", "env.MYORG_BUDGET_FILE"],
		]);
	});

	it("refuses a value that is not a Valibot schema", () => {
		expect(
			codes({
				...base(),
				env: { MYORG_BUDGET_A: { kind: "text" } as never },
				secrets: { MYORG_BUDGET_B: "token" as never },
			}),
		).toEqual([
			["invalid-env", "env.MYORG_BUDGET_A"],
			["invalid-env", "secrets.MYORG_BUDGET_B"],
		]);
	});

	it("refuses a name declared twice, in env or in secrets", () => {
		expect(
			codes({
				...base(),
				env: { MYORG_BUDGET_A: v.string() },
				secrets: { MYORG_BUDGET_A: v.string() },
			}),
		).toEqual([["duplicate", "secrets.MYORG_BUDGET_A"]]);
	});

	it("refuses more than one outbound allow-list in a plugin, counting secrets", () => {
		expect(
			codes({
				...base(),
				env: {
					MYORG_BUDGET_A_ALLOW_PRIVATE: outboundAllowList,
				},
				secrets: { MYORG_BUDGET_B_ALLOW_PRIVATE: outboundAllowList },
			}),
		).toEqual([["invalid-env", "env"]]);
	});
});
