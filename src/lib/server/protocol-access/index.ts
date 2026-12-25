/**
 * The protocol module: the only code that reads protocol text (`document_state`, `document_version`
 * and the published text columns, lint rule `tingbok/no-protocol-text-reads`). Text reaches a caller
 * through `readProtocolText`, the plugin reader or the attribution check, and the collaboration room
 * uses the loader after its own admission check.
 */
import { auth } from "../auth/index.ts";
import { db } from "../db/index.ts";
import { loadPolicy } from "../permissions/index.ts";
import type { ProtocolAccessDeps } from "./access.ts";

export {
	accessChecker,
	attributionOf,
	canEdit,
	canReadInternal,
	protocolReader,
	readProtocolText,
	type ProtocolAccessDeps,
	type TextVersion,
} from "./access.ts";
export {
	agendaGuardOf,
	compareVersions,
	CURRENT,
	listVersions,
	nameVersion,
	readVersion,
	restoreVersion,
	saveAutoVersion,
	type AppendIn,
	type HistoryUser,
	type Restored,
	type VersionContent,
	type VersionDiff,
	type VersionSummary,
} from "./history.ts";
export {
	compactDocument,
	currentSource,
	loadDocument,
	mergedUpTo,
	saveVersion,
	SOURCE_TEXT,
	type LoadedDocument,
	type VersionInput,
} from "./document.ts";

/** The dependencies of this instance: its database, its policy and the users' group snapshots. */
export function protocolAccessDeps(): ProtocolAccessDeps {
	return {
		database: db(),
		loadPolicy,
		groups: { current: (userId) => auth().groups.current(userId) },
	};
}
