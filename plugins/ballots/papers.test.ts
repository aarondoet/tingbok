import { afterEach, describe, expect, it, vi } from "vitest";
import { CAST_PATH, SIGNATURE_LENGTH, TOKEN_LENGTH } from "./paper-format.ts";
import {
	blankPapers,
	blindedOf,
	castVote,
	type Paper,
	signPapers,
} from "./papers.ts";
import { createKeys, digestOf, isSigned, signBlinded } from "./tokens.ts";

type Ready = Extract<Paper, { state: "ready" }>;

const keys = await createKeys();

/** The papers of one voter, blinded in the browser and signed by the server. */
async function signedPapers(count: number) {
	const blank = await blankPapers(keys.publicKey, count);
	const signatures = signBlinded(keys.privateKey, blindedOf(blank))!;
	const ready = (await signPapers(
		keys.publicKey,
		blank,
		signatures,
	)) as Ready[];
	return { blank, signatures, ready };
}

describe("the papers of a secret ballot", () => {
	it("carry a signature of the ballot that the server never saw with its token", async () => {
		const { blank, signatures, ready } = await signedPapers(3);
		expect(blindedOf(ready)).toEqual([]);
		expect(new Set(ready.map(({ token }) => token)).size).toBe(3);
		const seen = [...blindedOf(blank), ...signatures];
		for (const { token, signature } of ready) {
			expect(token).toHaveLength(TOKEN_LENGTH);
			expect(signature).toHaveLength(SIGNATURE_LENGTH);
			expect(isSigned(keys.publicKey, { token, signature })).toBe(true);
			expect(seen).not.toContain(token);
			expect(seen).not.toContain(signature);
		}
	});

	it("are good for their own ballot and their own token only", async () => {
		const [first, second] = (await signedPapers(2)).ready as [Ready, Ready];
		const other = await createKeys();
		expect(isSigned(other.publicKey, first)).toBe(false);
		expect(
			isSigned(keys.publicKey, {
				token: first.token,
				signature: second.signature,
			}),
		).toBe(false);
	});

	it("cannot be made with a signature that does not fit", async () => {
		const blank = await blankPapers(keys.publicKey, 2);
		const [one, two] = signBlinded(keys.privateKey, blindedOf(blank))!;
		await expect(
			signPapers(keys.publicKey, blank, [two!, one!]),
		).rejects.toThrow();
	});

	it("are not signed when a blinded value is no number of the key", () => {
		const tooLarge = Buffer.alloc(256, 0xff).toString("base64url");
		expect(signBlinded(keys.privateKey, [tooLarge])).toBeUndefined();
	});

	it("are remembered by a digest that depends on each of them", () => {
		expect(digestOf(["a", "b"])).toBe(digestOf(["a", "b"]));
		expect(digestOf(["a", "b"])).not.toBe(digestOf(["b", "a"]));
	});
});

describe("sending a vote", () => {
	afterEach(() => vi.unstubAllGlobals());
	const paper: Ready = { state: "ready", token: "t", signature: "s" };

	it("carries the paper and the option, and nothing that says who votes", async () => {
		const sent = vi.fn(async () => Response.json({ outcome: "counted" }));
		vi.stubGlobal("fetch", sent);
		expect(await castVote("b1", paper, "for")).toBe("counted");
		const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(CAST_PATH);
		expect(init).toMatchObject({
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		expect(JSON.parse(init.body as string)).toEqual({
			ballot: "b1",
			token: "t",
			signature: "s",
			option: "for",
		});
	});

	it("throws when the server does not answer for the vote", async () => {
		vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
		await expect(castVote("b1", paper, "for")).rejects.toThrow("503");
	});
});
