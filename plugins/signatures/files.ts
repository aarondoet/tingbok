/* Where the signed copies are in the plugin's storage: all files of a request start with its ID. */
import type { Storage } from "@tingbok/plugin-sdk";
import type { Request } from "./schema.ts";
import { type Version, VERSIONS } from "./types.ts";

type Named = Pick<Request, "id" | "copyId">;

/** The versions a protocol has. Only one with internal parts has two. */
export const versionsOf = ({
	internalHash,
}: Pick<Request, "internalHash">): readonly Version[] =>
	internalHash === null ? ["public"] : VERSIONS;

/** The signed copy of a version. Each signature with a certificate makes a new one, in a folder of its own. */
export const copyKey = ({ id, copyId }: Named, version: Version): string =>
	`copies/${id}/${copyId === null ? "" : `${copyId}/`}${version}.pdf`;

/** Deletes the files of a request, or with `except` all but its present copies. */
export async function removeCopies(
	storage: Pick<Storage, "delete" | "list">,
	requestId: string,
	{ except }: { except?: Request } = {},
): Promise<void> {
	const kept =
		except === undefined
			? []
			: VERSIONS.map((version) => copyKey(except, version));
	let after: string | undefined;
	do {
		const files = await storage.list({
			prefix: `copies/${requestId}/`,
			...(after === undefined ? {} : { after }),
		});
		for (const { key } of files) {
			if (!kept.includes(key)) await storage.delete(key);
		}
		after = files.at(-1)?.key;
	} while (after !== undefined);
}
