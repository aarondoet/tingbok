/*
 * The server's part of blind signatures (RFC 9474, RSABSSA-SHA384-PSS-Deterministic) for the papers of a secret
 * ballot. A paper is a random token of the voter's browser. The server signs it without seeing it, so the token it
 * gets back with a vote matches none of the values it signed. Every ballot has a key pair of its own: a signature
 * is good for that ballot only. The browser's part is in `papers.ts`.
 */
import {
	constants,
	createHash,
	createPrivateKey,
	createPublicKey,
	generateKeyPair,
	privateDecrypt,
	verify,
} from "node:crypto";
import { promisify } from "node:util";
import { SIGNATURE_BYTES } from "./paper-format.ts";

/** The salt of the PSS encoding: as long as the hash, as the RFC says. */
const SALT_BYTES = 48;

export interface BallotKeys {
	/** SPKI, base64url. */
	publicKey: string;
	/** PKCS #8, base64url. */
	privateKey: string;
}

export async function createKeys(): Promise<BallotKeys> {
	const { publicKey, privateKey } = await promisify(generateKeyPair)("rsa", {
		modulusLength: SIGNATURE_BYTES * 8,
	});
	return {
		publicKey: publicKey
			.export({ type: "spki", format: "der" })
			.toString("base64url"),
		privateKey: privateKey
			.export({ type: "pkcs8", format: "der" })
			.toString("base64url"),
	};
}

const bytes = (text: string) => Buffer.from(text, "base64url");

/**
 * Signs blinded tokens (base64url): the plain RSA operation, which is what a blind signature is. Undefined when one
 * of them is no number the key can sign.
 */
export function signBlinded(
	privateKey: string,
	blinded: readonly string[],
): string[] | undefined {
	const key = createPrivateKey({
		key: bytes(privateKey),
		format: "der",
		type: "pkcs8",
	});
	try {
		return blinded.map((value) =>
			privateDecrypt(
				{ key, padding: constants.RSA_NO_PADDING },
				bytes(value),
			).toString("base64url"),
		);
	} catch {
		return undefined;
	}
}

/** Whether a token carries a signature of the ballot's key. */
export function isSigned(
	publicKey: string,
	{ token, signature }: { token: string; signature: string },
): boolean {
	return verify(
		"sha384",
		bytes(token),
		{
			key: createPublicKey({
				key: bytes(publicKey),
				format: "der",
				type: "spki",
			}),
			padding: constants.RSA_PKCS1_PSS_PADDING,
			saltLength: SALT_BYTES,
		},
		bytes(signature),
	);
}

/** What the ballot remembers of the blinded tokens it signed for a voter, to answer the same request again. */
export const digestOf = (blinded: readonly string[]) =>
	createHash("sha256").update(blinded.join(".")).digest("base64url");
