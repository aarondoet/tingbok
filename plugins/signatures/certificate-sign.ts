/*
 * Signs with a certificate, in the browser. The key is made here for this one signature and cannot be read out, not even
 * by this page. The server only gets its public half, and the signatures.
 */
import type { usePluginActions } from "@tingbok/plugin-sdk/client";
import type { SIGN_PROBLEMS } from "./actions.ts";

type Actions = ReturnType<typeof usePluginActions<"tingbok:signatures">>;
type Problem = (typeof SIGN_PROBLEMS)[number] | "insecure";

const KEY = { name: "ECDSA", namedCurve: "P-256" };
/** How often to begin again when somebody else signs at the same moment. */
const ATTEMPTS = 3;

const toBase64 = (bytes: ArrayBuffer): string =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
	Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

export async function signWithCertificate(
	actions: Pick<Actions, "prepare" | "complete">,
	input: { requestId: string; roleId: string },
): Promise<{ problem?: Problem }> {
	// Browsers offer keys to pages with a secure connection only.
	if (!isSecureContext) return { problem: "insecure" };
	const { subtle } = crypto;
	const { publicKey, privateKey } = await subtle.generateKey(KEY, false, [
		"sign",
		"verify",
	]);
	const known = toBase64(await subtle.exportKey("spki", publicKey));
	for (let left = ATTEMPTS; ; left -= 1) {
		const { problem, attempt } = await actions.prepare({
			...input,
			publicKey: known,
		});
		if (attempt === undefined) return { problem: problem! };
		const signatures = await Promise.all(
			attempt.toSign.map(async (data) =>
				toBase64(
					await subtle.sign(
						{ name: KEY.name, hash: "SHA-256" },
						privateKey,
						fromBase64(data),
					),
				),
			),
		);
		const answer = await actions.complete({
			attemptId: attempt.id,
			signatures,
		});
		if (answer.problem !== "moved" || left === 1) return answer;
	}
}
