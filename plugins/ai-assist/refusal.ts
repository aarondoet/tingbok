/*
 * Why a service gave no answer: a code, and how long it asked to wait. The text of an error is never kept, because it
 * could hold an address, a key or what was sent.
 */
export type Refusal = { problem: string; waitSeconds?: number };

/** A service that gave no usable answer. */
export class RefusedError extends Error {
	readonly refusal: Refusal;

	constructor(refusal: Refusal) {
		super(`The AI service gave no answer: ${refusal.problem}`);
		this.refusal = refusal;
	}
}

/** The refusal an answer means. */
export function refusedBy(response: Response): RefusedError {
	const wait = Number(response.headers.get("retry-after") ?? "");
	return new RefusedError({
		problem: `status-${response.status}`,
		...(Number.isFinite(wait) && wait > 0 ? { waitSeconds: wait } : {}),
	});
}

/** The refusal an error means. What the host refuses to call (`ctx.http`) names its `problem`. */
export function refusalOf(error: unknown): Refusal {
	if (error instanceof RefusedError) return error.refusal;
	const { problem } = error as { problem?: unknown };
	return { problem: typeof problem === "string" ? problem : "unreachable" };
}

const FINAL = new Set([
	"not-allowed",
	"gone",
	"private-address",
	"not-https",
	...[400, 401, 402, 403, 404, 413, 415, 422].map((code) => `status-${code}`),
]);

/** Whether trying again cannot help before somebody changes something. */
export const isFinal = ({ problem }: Refusal): boolean => FINAL.has(problem);
