/*
 * The plain values the plugin shares between its server and its pages, and what other plugins get from it: whether a
 * protocol is signed, its signed copy, and an event for each step.
 */

/**
 * How strongly the signatures of a meeting type prove who gave them. `simple`: somebody signed in, who confirmed it by
 * signing in again. `advanced`: in addition, their browser signed the PDF with a key of its own and a certificate.
 */
export const LEVELS = ["simple", "advanced"] as const;
export type Level = (typeof LEVELS)[number];

/** A role that has to sign the protocols of a meeting type. Any member of its people group may do so. */
export interface Role {
	id: string;
	name: string;
	groupId: string;
}

/**
 * Whether signatures with certificates are possible. `missing`: the operator gave no authority or no timestamp service.
 * `broken`: the secret cannot be used. `expired`: its certificates are not valid now.
 */
export const CERTIFICATE_STATES = [
	"ready",
	"missing",
	"broken",
	"expired",
] as const;
export type CertificateState = (typeof CERTIFICATE_STATES)[number];

/** `waiting`: until the minutes are approved. `open`: can be signed. `signed`: everybody has signed. */
export const STATES = ["waiting", "open", "signed"] as const;
export type State = (typeof STATES)[number];

export const VERSIONS = ["public", "internal"] as const;
export type Version = (typeof VERSIONS)[number];

export const ROLES_MAX = 10;
export const NAME_MAX = 100;
export const DAYS_MAX = 90;
/** The most protocols on the page of those to sign. */
export const LIST_MAX = 100;

/** The server-side exports of `tingbok:signatures`. Both answer for whoever the calling code acts for. */
export interface SignaturesExports {
	/**
	 * How far the signatures of a published protocol are, with the names of the roles that are missing. Undefined when it
	 * needs none, is not published, or may not be read.
	 */
	statusOf(
		protocolId: string,
	): Promise<{ state: State; missing: string[] } | undefined>;
	/**
	 * The signed copy: the published PDF with a page about its signatures at the end. Undefined until every role has
	 * signed, and for whoever may not read that version.
	 */
	signedPdf(input: {
		protocolId: string;
		version?: Version;
	}): Promise<{ bytes: Uint8Array; filename: string } | undefined>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"tingbok:signatures": SignaturesExports;
	}
	interface PluginEvents {
		/** A published protocol can be signed from now on. */
		"tingbok:signatures/signatures.requested": {
			protocolId: string;
			typeId: string;
		};
		/** The last missing role signed a protocol. */
		"tingbok:signatures/protocol.signed": {
			protocolId: string;
			typeId: string;
		};
		/** A meeting type needs other signatures than before. */
		"tingbok:signatures/settings.changed": { typeId: string };
	}
}
