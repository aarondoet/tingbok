import { describe, expect, it } from "vitest";
import type { PluginId } from "@tingbok/plugin-sdk";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import {
	adminView,
	datasetAccessText,
	dependencyText,
	hintText,
	reasonText,
	warningText,
} from "./admin-text.ts";
import type { DependencyView } from "./catalogue.ts";

useLocale("en");

const id = (value: string) => value as PluginId;

describe("the plugin admin's texts", () => {
	it("says why a plugin cannot run, for every reason", () => {
		expect(
			reasonText({
				code: "missing-dependency",
				dependency: id("fixture:a"),
				range: "^1.0.0",
			}),
		).toBe("It requires fixture:a ^1.0.0, which is not installed.");
		expect(
			reasonText({
				code: "version-mismatch",
				dependency: id("fixture:a"),
				range: "^1.0.0",
				found: "2.0.0",
			}),
		).toBe("It requires fixture:a ^1.0.0, but 2.0.0 is installed.");
		expect(
			reasonText({
				code: "dependency-unavailable",
				dependency: id("fixture:a"),
				because: "disabled",
			}),
		).toBe("It requires fixture:a, which is disabled.");
		expect(
			reasonText({
				code: "dependency-unavailable",
				dependency: id("fixture:a"),
				because: "blocked",
			}),
		).toBe("It requires fixture:a, which cannot run.");
		expect(
			reasonText({ code: "cycle", cycle: [id("fixture:a"), id("fixture:b")] }),
		).toBe("It is part of a dependency cycle: fixture:a, fixture:b.");
		expect(
			reasonText({
				code: "conflict",
				kind: "route",
				claim: "/x/a",
				with: id("fixture:b"),
			}),
		).toBe("It conflicts with fixture:b over the route /x/a.");
		expect(reasonText({ code: "permissions", message: "clash" })).toBe(
			"Its permissions do not fit with those of the other plugins.",
		);
	});

	it("says what a warning and a suggestion mean", () => {
		expect(
			warningText({
				code: "optional-version-mismatch",
				dependency: id("fixture:a"),
				range: "^1.0.0",
				found: "2.0.0",
			}),
		).toBe(
			"fixture:a 2.0.0 is installed, but this plugin needs ^1.0.0; it runs without fixture:a.",
		);
		expect(
			warningText({
				code: "unknown-implication-source",
				target: "fixture:x.export",
				source: "core:nothing",
			}),
		).toBe(
			"The permission fixture:x.export implies core:nothing, which no enabled plugin registers.",
		);
		expect(
			hintText({
				code: "recommended-not-enabled",
				dependency: id("fixture:a"),
				range: "^1.0.0",
			}),
		).toBe("Recommended: enable fixture:a.");
		expect(
			hintText({
				code: "recommended-not-installed",
				dependency: id("fixture:a"),
				range: "^1.0.0",
			}),
		).toBe("Recommended: fixture:a ^1.0.0 is not installed.");
		expect(
			hintText({
				code: "needs-update",
				dependency: id("fixture:a"),
				range: "^2.0.0",
				found: "1.0.0",
			}),
		).toBe("Recommended: update fixture:a to ^2.0.0; 1.0.0 is installed.");
	});

	it("describes a dependency by its kind and its state on this instance", () => {
		const base: DependencyView = {
			kind: "required",
			dependency: id("fixture:a"),
			range: "^1.0.0",
			satisfied: true,
			running: true,
		};
		expect(dependencyText(base)).toEqual({
			relation: "Requires fixture:a ^1.0.0",
			state: "fixture:a runs.",
		});
		expect(
			dependencyText({
				...base,
				kind: "optional",
				running: false,
				found: "1.0.0",
			}),
		).toEqual({
			relation: "Uses fixture:a ^1.0.0 if it is present",
			state: "fixture:a is not running.",
		});
		expect(
			dependencyText({ ...base, kind: "recommended", running: false }),
		).toEqual({
			relation: "Recommends fixture:a ^1.0.0",
			state: "fixture:a is not installed.",
		});
		expect(
			dependencyText({
				...base,
				running: false,
				found: "2.0.0",
				satisfied: false,
			}),
		).toEqual({
			relation: "Requires fixture:a ^1.0.0",
			state: "fixture:a 2.0.0 is installed and does not match.",
		});
	});
});

describe("the admin page's view of a plugin", () => {
	it("keeps the facts of the plugin and turns its reasons, warnings, suggestions and dependencies into sentences", () => {
		const view = adminView({
			id: id("fixture:beta"),
			title: "Beta",
			description: "The beta plugin",
			version: "2.0.0",
			installedVersion: "1.0.0",
			enabled: true,
			running: false,
			status: "blocked",
			reasons: [{ code: "permissions", message: "clash" }],
			warnings: [],
			hints: [
				{
					code: "recommended-not-enabled",
					dependency: id("fixture:a"),
					range: "^1.0.0",
				},
			],
			dependencies: [
				{
					kind: "required",
					dependency: id("fixture:a"),
					range: "^1.0.0",
					satisfied: false,
					running: false,
				},
			],
			dependents: [id("fixture:c")],
			degradedDependents: [],
			datasetAccess: "read",
			protocolAccess: ["attachments", "lifecycle", "edit", "create"],
			hasMigrations: false,
			hasData: true,
		});
		expect(view).toEqual({
			id: "fixture:beta",
			title: "Beta",
			description: "The beta plugin",
			version: "2.0.0",
			installedVersion: "1.0.0",
			enabled: true,
			running: false,
			status: "blocked",
			reasons: ["Its permissions do not fit with those of the other plugins."],
			warnings: [],
			hints: ["Recommended: enable fixture:a."],
			dependencies: [
				{
					relation: "Requires fixture:a ^1.0.0",
					state: "fixture:a is not installed.",
				},
			],
			dependents: ["fixture:c"],
			degradedDependents: [],
			datasetAccess:
				"It can read all data of this instance and of its plugins.",
			protocolAccess: [
				"It can change the text of protocols by itself, without a user asking for it.",
				"It can create planned protocols by itself and delete them while they are planned.",
				"It can start, compile, reopen, publish and unpublish protocols by itself.",
				"It can add attachments to protocols and remove them by itself.",
			],
			hasData: true,
		});
	});

	it("says when a plugin may delete data as well", () => {
		expect(datasetAccessText("purge")).toBe(
			"It can read and delete all data of this instance and of its plugins.",
		);
	});
});
