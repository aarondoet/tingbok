/*
 * Why a service did not take a file: a code, and how long it asked to wait. The text of an error is never kept,
 * because it could hold an address or a password.
 */
export type Refusal = { problem: string; waitSeconds?: number };

/** A service that cannot take a file now. */
export class RefusedError extends Error {
	readonly refusal: Refusal;

	constructor(refusal: Refusal) {
		super(`The archive did not take a file: ${refusal.problem}`);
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
