/*
 * A ZIP archive written as a stream (yazl, ADR 0073). Entries are added one after the other: `add`
 * resolves once the entry's bytes were taken, so nothing but the current entry is held open. The reader of
 * `output` paces the writer, and a reader that goes away fails the pending `add`.
 */
import type { PassThrough } from "node:stream";
import { Readable } from "node:stream";
import { ZipFile } from "yazl";
import { dateFromInstant } from "#lib/time/interop.ts";
import type { Temporal } from "#lib/time/temporal.ts";

/** The archive's reader went away, or the archive failed, before it was complete. */
export class ZipClosedError extends Error {
	override name = "ZipClosedError";
	constructor() {
		super("The archive was closed before it was complete");
	}
}

export type ZipWriter = {
	/** The archive's bytes. */
	readonly output: Readable;
	/** Adds an entry; `compress` is worth it for text, not for files that are compressed already. */
	add(
		path: string,
		content: Readable | string,
		options: { compress: boolean },
	): Promise<void>;
	/** Finishes the archive after the last entry. */
	end(): void;
	/** Gives the archive up: its reader gets the error. */
	fail(error: Error): void;
};

/** A new archive whose entries all carry the time `at`. */
export function createZip(at: Temporal.Instant): ZipWriter {
	const zip = new ZipFile();
	const output = zip.outputStream as PassThrough;
	const mtime = dateFromInstant(at);
	return {
		output,
		add(path, content, { compress }) {
			const source =
				typeof content === "string"
					? Readable.from([Buffer.from(content, "utf8")])
					: content;
			return new Promise<void>((resolve, reject) => {
				const settle = (error?: Error) => {
					output.off("close", onClose);
					if (error === undefined) return resolve();
					source.destroy();
					reject(error);
				};
				const onClose = () => settle(new ZipClosedError());
				if (output.destroyed) return onClose();
				output.once("close", onClose);
				source.once("end", () => settle());
				source.once("error", (error) => {
					settle(error);
					output.destroy(error);
				});
				zip.addReadStream(source, path, { mtime, compress });
			});
		},
		end() {
			zip.end();
		},
		fail(error) {
			output.destroy(error);
		},
	};
}
