import type { IdentityAssign } from "@tingbok/plugin-sdk";

/**
 * The server part of the owner of identity namespace `P`, for the ID pass. An attached front-matter
 * entry (`attendees[*]`, bound by builtin:attendance) that names a guest and has no id gets a guest of
 * the people registry's own sequence. Every other request is not ours and gets no id.
 */
export function guestAssign(
	createGuest: (input: {
		displayName: string;
	}) => Promise<{ personId: string }>,
): IdentityAssign {
	return async (request) => {
		if (request.kind !== "entry") return undefined;
		const guest = request.entry?.guest;
		if (typeof guest !== "string" || request.entry?.id !== undefined) {
			return undefined;
		}
		return (await createGuest({ displayName: guest })).personId;
	};
}
