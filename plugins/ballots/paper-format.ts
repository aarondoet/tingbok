/* What the browser and the server agree on for the papers of a secret ballot. */

/** Where the votes on papers are sent, without the session. */
export const CAST_PATH = "/api/v1/plugins/tingbok/ballots/cast";

/** The bytes of a token, and of a blinded token or a signature (RSA with 2048 bits). */
export const TOKEN_BYTES = 32;
export const SIGNATURE_BYTES = 256;

/** The length of that many bytes in base64url without padding. */
const encodedLength = (bytes: number) => Math.ceil((bytes * 4) / 3);

export const TOKEN_LENGTH = encodedLength(TOKEN_BYTES);
export const SIGNATURE_LENGTH = encodedLength(SIGNATURE_BYTES);
