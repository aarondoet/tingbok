/*
 * The file of a protocol that a target gets: the PDF kept at publishing or the signed one, and only once the moment
 * has come that its meeting type waits for.
 */
import type { ProtocolSummary, ServerContext } from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import { createHash } from "node:crypto";
import type { Moment, Version } from "./types.ts";

export type ArchiveFile = { bytes: Uint8Array; hash: string };

export function createFiles(ctx: ServerContext) {
	const meetings = () => ctx.plugins.get("builtin:meetings");
	const signatures = () => ctx.plugins.get("tingbok:signatures");

	/** The moments the plugins that run can tell. */
	const available = (): Moment[] => [
		"published",
		...(meetings() ? ["approved" as const] : []),
		...(signatures() ? ["signed" as const] : []),
	];

	/** Whether the moment has come for a published protocol. */
	const isReached = async (
		protocolId: string,
		moment: Moment,
	): Promise<boolean> => {
		if (moment === "published") return true;
		if (moment === "signed") {
			return (await signatures()?.statusOf(protocolId))?.state === "signed";
		}
		const approval = await meetings()?.approvalOf(protocolId);
		return (
			approval !== undefined &&
			approval.state !== "unapproved" &&
			approval.stale !== true
		);
	};

	/** The file as it is now. Undefined when the protocol is not published, or not that far yet. */
	const fileOf = async (
		{ id: protocolId, status, hasInternal }: ProtocolSummary,
		{ moment, version }: { moment: Moment; version: Version },
	): Promise<ArchiveFile | undefined> => {
		if (status !== "published" || !(await isReached(protocolId, moment))) {
			return undefined;
		}
		const wanted = {
			protocolId,
			// A protocol without internal parts has one PDF only.
			version:
				version === "complete" && hasInternal
					? ("internal" as const)
					: ("public" as const),
		};
		let bytes: Uint8Array | undefined;
		if (moment === "signed") {
			bytes = (await signatures()!.signedPdf(wanted))?.bytes;
		} else {
			const file = await ctx.protocols.exportPdf(wanted);
			// One that is printed now would be another file each time.
			if (file?.stored === true) bytes = file.bytes;
		}
		if (bytes === undefined) {
			ctx.logger.warn(
				{ protocolId, moment },
				"A protocol cannot be archived: its stored PDF is missing",
			);
			return undefined;
		}
		return { bytes, hash: createHash("sha256").update(bytes).digest("hex") };
	};

	return { available, isReached, fileOf };
}
export type Files = ReturnType<typeof createFiles>;
