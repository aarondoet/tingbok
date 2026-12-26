/*
 * The browser's part of a secret ballot. For each head a voter votes for, the browser makes a random token and
 * blinds it; the server signs the blinded value, and the browser takes the blinding off again. The token with that
 * signature is a paper: it proves that a voter of this ballot got it, and nobody can tell which one (RFC 9474).
 *
 * The papers are kept in the browser's storage until they are used, before anything is sent: a request that got
 * lost can be repeated with the same values. Without them the votes are lost, since the server cannot hand out
 * papers twice.
 */
import { RSABSSA } from "@cloudflare/blindrsa-ts";
import { CAST_PATH, TOKEN_BYTES } from "./paper-format.ts";
import type { Option } from "./model.ts";

/** A paper before it is signed (`inverse` takes the blinding off), when it can be used, and when it was. */
export type Paper =
	| { state: "blank"; token: string; blinded: string; inverse: string }
	| { state: "ready"; token: string; signature: string }
	| { state: "used" };

const suite = RSABSSA.SHA384.PSS.Deterministic();

const encode = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
const decode = (text: string) =>
	Uint8Array.from(
		atob(text.replaceAll("-", "+").replaceAll("_", "/")),
		(char) => char.charCodeAt(0),
	);

const importKey = (publicKey: string) =>
	crypto.subtle.importKey(
		"spki",
		decode(publicKey),
		{ name: "RSA-PSS", hash: "SHA-384" },
		true,
		["verify"],
	);

/** New blank papers for the ballot with this key. */
export async function blankPapers(
	publicKey: string,
	count: number,
): Promise<Paper[]> {
	const key = await importKey(publicKey);
	const papers: Paper[] = [];
	for (let made = 0; made < count; made += 1) {
		const token = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
		const { blindedMsg, inv } = await suite.blind(key, token);
		papers.push({
			state: "blank",
			token: encode(token),
			blinded: encode(blindedMsg),
			inverse: encode(inv),
		});
	}
	return papers;
}

/** The blinded values the server is asked to sign: none once the papers are signed. */
export const blindedOf = (papers: readonly Paper[]) =>
	papers.flatMap((paper) => (paper.state === "blank" ? [paper.blinded] : []));

/** Takes the blinding off the signatures. Throws when one does not fit, so that nobody votes with a bad paper. */
export async function signPapers(
	publicKey: string,
	papers: readonly Paper[],
	signatures: readonly string[],
): Promise<Paper[]> {
	const key = await importKey(publicKey);
	const blank = papers.filter((paper) => paper.state === "blank");
	return Promise.all(
		blank.map(async ({ token, inverse }, index) => ({
			state: "ready" as const,
			token,
			signature: encode(
				await suite.finalize(
					key,
					decode(token),
					decode(signatures[index]!),
					decode(inverse),
				),
			),
		})),
	);
}

/**
 * Sends the vote on a paper. The request carries no session and no referrer, so it does not say who votes. Throws
 * when no answer arrives; the same paper can then be sent again, and counts once.
 */
export async function castVote(
	ballot: string,
	{ token, signature }: Extract<Paper, { state: "ready" }>,
	option: Option,
): Promise<"counted" | "already" | "closed" | "invalid"> {
	const response = await fetch(CAST_PATH, {
		method: "POST",
		credentials: "omit",
		referrerPolicy: "no-referrer",
		cache: "no-store",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ballot, token, signature, option }),
	});
	if (!response.ok) throw new Error(`The vote was refused: ${response.status}`);
	return ((await response.json()) as { outcome: "counted" }).outcome;
}

const PREFIX = "tingbok-ballots:";

/** The papers of one voter in one ballot: a device may be handed around. */
const storageKey = (ballot: string, personId: string) =>
	`${PREFIX}${ballot}:${personId}`;

export function readPapers(
	storage: Storage,
	ballot: string,
	personId: string,
): Paper[] | undefined {
	const stored = storage.getItem(storageKey(ballot, personId));
	return stored === null ? undefined : (JSON.parse(stored) as Paper[]);
}

export function keepPapers(
	storage: Storage,
	{ ballot, personId }: { ballot: string; personId: string },
	papers: readonly Paper[],
): void {
	storage.setItem(storageKey(ballot, personId), JSON.stringify(papers));
}

/** Removes everyone's papers of a ballot that is over. */
export function forgetBallot(storage: Storage, ballot: string): void {
	for (const key of Object.keys(storage)) {
		if (key.startsWith(`${PREFIX}${ballot}:`)) storage.removeItem(key);
	}
}
