/** What was wrong with a manifest, so tools can react without parsing messages. */
export type ManifestErrorCode =
	| "invalid-id"
	| "invalid-version"
	| "invalid-range"
	| "invalid-permission"
	| "invalid-hook-point"
	| "invalid-rule-action"
	| "invalid-field"
	| "duplicate";

/** One validation problem: where it is, what kind it is and a readable explanation. */
export interface ManifestIssue {
	code: ManifestErrorCode;
	/** The location in the manifest, such as `dependencies.required.builtin:calendar`. */
	path: string;
	message: string;
}

/** Thrown for an invalid manifest; carries every problem found, not just the first. */
export class ManifestValidationError extends Error {
	readonly issues: readonly ManifestIssue[];

	constructor(pluginId: string, issues: readonly ManifestIssue[]) {
		super(
			`Invalid manifest of ${pluginId}:\n${issues
				.map((issue) => `- ${issue.path}: ${issue.message}`)
				.join("\n")}`,
		);
		this.name = "ManifestValidationError";
		this.issues = issues;
	}
}
