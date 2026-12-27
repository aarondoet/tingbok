import { expect, it } from "vitest";
import * as sdk from "./index.ts";
import * as i18n from "./i18n/index.ts";

it("exports the authoring helpers and runtime values", () => {
	expect(Object.keys(sdk).sort()).toEqual(
		[
			"ActionAbort",
			"DATASET_OWNER_KINDS",
			"DATASET_PAGE_LIMIT",
			"BUILTIN_NAMESPACE",
			"HookAbort",
			"LEVELS",
			"ManifestValidationError",
			"PLUGIN_ID_PATTERN",
			"attendanceOf",
			"attendeesOf",
			"bumpVersion",
			"compareVersions",
			"createActionsClient",
			"defineClient",
			"definePlugin",
			"defineServer",
			"exportsFor",
			"isPluginId",
			"isValidRange",
			"isValidVersion",
			"manifestIssues",
			"matchPerson",
			"parsePluginId",
			"ruleFitsScope",
			"isOutboundAllowList",
			"outboundAllowList",
			"NO_OUTBOUND_POLICY",
			"OutboundPolicyError",
			"grantFor",
			"parseOutboundPolicy",
			"readOutboundPolicy",
			"referenceLink",
			"satisfiesRange",
			"summarySection",
			"summaryText",
			"syntaxContributions",
			"validateManifest",
		].sort(),
	);
});

it("exports Message, setContextProvider and toTree from /i18n", () => {
	expect(Object.keys(i18n).sort()).toEqual([
		"Message",
		"messageByKey",
		"setContextProvider",
		"toTree",
	]);
});
