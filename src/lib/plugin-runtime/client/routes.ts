/*
 * Page paths of plugins in the browser: `ctx.ui.route("/tasks/:id")` mounts under
 * `/x/<namespace>/<name>/…` (and under `/p/x/…` when public). The grammar matches the server's
 * route paths (`src/lib/plugin-runtime/registrations.ts`): a name or a `:parameter` per segment.
 */

const LITERAL = /^[a-z0-9][a-z0-9._-]*$/;
const PARAM = /^:[a-zA-Z][a-zA-Z0-9]*$/;

export type Segment = { literal: string } | { param: string };

export class RoutePathError extends Error {}

/** Parses a path that starts with `/` into its segments; `/` alone has none. */
export function parseRoutePath(path: string): Segment[] {
	if (!path.startsWith("/")) {
		throw new RoutePathError(`A page path starts with "/": "${path}"`);
	}
	if (path === "/") return [];
	return path
		.slice(1)
		.split("/")
		.map((part): Segment => {
			if (PARAM.test(part)) return { param: part.slice(1) };
			if (LITERAL.test(part)) return { literal: part };
			throw new RoutePathError(
				`The page path "${path}" has a segment that is neither a name nor a :parameter`,
			);
		});
}

/** The parameters when `parts` matches `pattern` exactly, otherwise `undefined`. */
export function matchSegments(
	pattern: readonly Segment[],
	parts: readonly string[],
): Record<string, string> | undefined {
	if (pattern.length !== parts.length) return undefined;
	const params: Record<string, string> = {};
	for (const [index, segment] of pattern.entries()) {
		const part = parts[index]!;
		if ("param" in segment) {
			params[segment.param] = part;
		} else if (segment.literal !== part) {
			return undefined;
		}
	}
	return params;
}

/** Two patterns clash when they have the same length and the same literals in the same places. */
export function sameShape(
	a: readonly Segment[],
	b: readonly Segment[],
): boolean {
	return (
		a.length === b.length &&
		a.every((segment, index) => {
			const other = b[index]!;
			if ("param" in segment) return "param" in other;
			return "literal" in other && other.literal === segment.literal;
		})
	);
}

/** The number of literal segments: more literals are more specific. */
export const literalCount = (pattern: readonly Segment[]): number =>
	pattern.filter((segment) => "literal" in segment).length;
