import type { I18nKey } from "../i18n/types.ts";

/** What was wrong with a manifest, so tools can react without parsing messages. */
export type ManifestErrorCode =
	| "invalid-id"
	| "invalid-version"
	| "invalid-range"
	| "invalid-permission"
	| "invalid-hook-point"
	| "invalid-slot"
	| "invalid-component"
	| "invalid-rule-action"
	| "invalid-rule-trigger"
	| "invalid-field"
	| "invalid-env"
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

/**
 * Thrown from an action's handler to refuse the call with a reason the user can read. The server answers
 * the call with the typed error `action-refused` (409) carrying that reason in the request's language, so the
 * browser shows the reason and not a generic failure. Any other error from a handler stays a generic failure.
 */
export class ActionAbort extends Error {
	readonly reason: I18nKey;

	constructor(reason: I18nKey, options?: { cause?: unknown }) {
		super(`Action refused: ${reason.key}`, options);
		this.name = "ActionAbort";
		this.reason = reason;
	}
}

/**
 * Thrown to refuse whoever the code acts for: the caller of an action or a route gets the same answer as for a
 * missing permission (403, or 401 for a visitor who is not signed in). The message is for the developer; no
 * caller sees it. An export that writes throws it for a caller without the rights.
 */
export class AccessDenied extends Error {
	constructor(message = "whoever this code acts for may not do this") {
		super(message);
		this.name = "AccessDenied";
	}
}
