/**
 * RS256 signing and verification with node:crypto only, so the mock has no dependencies and runs
 * from its sources in a plain Node container. The key is generated once and kept in a git-ignored
 * directory (`.dev/` by default); no key is ever committed.
 */
import {
	createHash,
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	type KeyObject,
	sign,
	verify,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type SigningKey = {
	kid: string;
	privateKey: KeyObject;
	publicJwk: JsonWebKey & { kid: string };
};

/** Loads the key from `file`, or generates and stores a new one. */
export function loadOrCreateKey(file: string): SigningKey {
	let privateKey: KeyObject;
	if (existsSync(file)) {
		privateKey = createPrivateKey({
			key: readFileSync(file, "utf8"),
			format: "pem",
		});
	} else {
		({ privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }));
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), {
			mode: 0o600,
		});
	}
	const jwk = createPublicKey(privateKey).export({ format: "jwk" });
	const kid = createHash("sha256")
		.update(`${jwk.n}.${jwk.e}`)
		.digest("base64url")
		.slice(0, 16);
	return {
		kid,
		privateKey,
		publicJwk: { ...jwk, kid, alg: "RS256", use: "sig" },
	};
}

const base64url = (value: string | Buffer) =>
	Buffer.from(value).toString("base64url");

export function signJwt(
	key: SigningKey,
	payload: Record<string, unknown>,
): string {
	const header = base64url(
		JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.kid }),
	);
	const body = base64url(JSON.stringify(payload));
	const signature = sign(
		"RSA-SHA256",
		Buffer.from(`${header}.${body}`),
		key.privateKey,
	);
	return `${header}.${body}.${signature.toString("base64url")}`;
}

/** Verifies a JWT signed by `key` and returns its payload, or undefined when it is invalid or expired. */
export function verifyJwt(
	key: SigningKey,
	token: string,
	now: number,
): Record<string, unknown> | undefined {
	const parts = token.split(".");
	if (parts.length !== 3) return undefined;
	const [header, body, signature] = parts as [string, string, string];
	const valid = verify(
		"RSA-SHA256",
		Buffer.from(`${header}.${body}`),
		createPublicKey(key.privateKey),
		Buffer.from(signature, "base64url"),
	);
	if (!valid) return undefined;
	const payload = JSON.parse(
		Buffer.from(body, "base64url").toString("utf8"),
	) as Record<string, unknown>;
	if (typeof payload.exp === "number" && payload.exp <= now) return undefined;
	return payload;
}

/** PKCE S256: base64url(sha256(verifier)). */
export function pkceChallenge(verifier: string): string {
	return createHash("sha256").update(verifier).digest("base64url");
}
