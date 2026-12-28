/*
 * Runs pandoc. Each conversion is a program of its own, without environment, network or files (`--sandbox`), that
 * gets the page on its standard input and answers with the document. Time and memory are limited, and only a few run
 * at the same time on an instance; the others wait for their turn.
 */
import { spawn } from "node:child_process";
import { shapeDocument, wholePage } from "./document.ts";
import type { Format } from "./formats.ts";

/** Pandoc's exit code when it needs more memory than it may have. */
const HEAP_EXHAUSTED = 251;

/** The page is too large for the time or the memory a conversion may take. */
export class ConversionLimitError extends Error {
	override name = "ConversionLimitError";
}

export type ConverterOptions = {
	/** The path of pandoc. */
	program: string;
	/** The most conversions at the same time. */
	size?: number;
	/** The time for one conversion, the wait for its turn included. */
	timeoutMs?: number;
	/** The memory one conversion may use, as pandoc's runtime takes it (`768M`). */
	memory?: string;
};

export type Convert = (html: string, format: Format) => Promise<Uint8Array>;

function run(
	{ program, memory }: Required<ConverterOptions>,
	args: readonly string[],
	input: string,
	signal: AbortSignal,
): Promise<Buffer<ArrayBuffer>> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			program,
			["+RTS", `-M${memory}`, "-RTS", "--sandbox", ...args],
			{
				cwd: "/",
				env: {},
				// What it reports can quote the text of the protocol, which does not belong in a log.
				stdio: ["pipe", "pipe", "ignore"],
				signal,
				killSignal: "SIGKILL",
			},
		);
		const chunks: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) resolve(Buffer.concat(chunks));
			else if (code === HEAP_EXHAUSTED)
				reject(new ConversionLimitError("pandoc ran out of memory"));
			else reject(new Error(`pandoc failed with exit code ${code}`));
		});
		// It may end before it has read everything. Its exit code then says why.
		child.stdin.on("error", () => undefined);
		child.stdin.end(input);
	});
}

export function createConverter({
	program,
	size = 2,
	timeoutMs = 30_000,
	memory = "768M",
}: ConverterOptions): Convert {
	const options = { program, size, timeoutMs, memory };
	let active = 0;
	const waiting: (() => void)[] = [];

	/**
	 * Waits for a turn. Whoever has one started earlier and ends at an earlier deadline, so the turn comes before the
	 * time of the one that waits is over.
	 */
	const turn = (): Promise<void> => {
		if (active < size) {
			active += 1;
			return Promise.resolve();
		}
		return new Promise((resolve) => waiting.push(resolve));
	};
	const done = (): void => {
		const next = waiting.shift();
		if (next) next();
		else active -= 1;
	};

	return async (html, format) => {
		const signal = AbortSignal.timeout(timeoutMs);
		try {
			await turn();
			try {
				signal.throwIfAborted();
				const read = ["--from=html", "--to=json"];
				const page = await run(options, read, wholePage(html), signal);
				const write = ["--from=json", `--to=${format}`, "--output=-"];
				return await run(
					options,
					write,
					shapeDocument(page.toString("utf8")),
					signal,
				);
			} finally {
				done();
			}
		} catch (error) {
			if (!signal.aborted) throw error;
			throw new ConversionLimitError("pandoc was not finished in time", {
				cause: error,
			});
		}
	};
}
