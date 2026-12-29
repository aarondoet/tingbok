import { PDF, type TimestampAuthority } from "@libpdf/core";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { generateKeyPairSync, sign as signWith } from "node:crypto";
import * as pkijs from "pkijs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { readPdf } from "../../tests/helpers/pdf.ts";
import { type Authority, certify, readAuthority } from "./authority.ts";
import {
	addSignature,
	dataToSign,
	finishCopy,
	startCopy,
} from "./certified-copy.ts";
import {
	makeAuthority,
	makeTimestampService,
	signaturesIn,
	type TestAuthority,
	type TestTimestampService,
	verifySignature,
	verifyTimestamp,
} from "./tests/helpers/authority.ts";
import { pdfOf } from "./tests/helpers/pdf.ts";
import { createTimestamps } from "./timestamps.ts";

useLocale("en");

let test: TestAuthority;
let authority: Authority;
let service: TestTimestampService;
let timestampAuthority: TimestampAuthority;
beforeAll(() => {
	test = makeAuthority();
	authority = readAuthority(test.secret);
	service = makeTimestampService();
	timestampAuthority = createTimestamps(
		{
			fetch: async (_url, init) =>
				new Response(service.answer(init!.body as Uint8Array)),
		},
		{ url: "https://time.example", now: () => Temporal.Now.instant() },
	);
});

const ROLES = [
	{ id: "chair", name: "Chair" },
	{ id: "writer", name: "Minute taker" },
];
const start = async () =>
	startCopy({
		published: await pdfOf("The minutes."),
		hashes: [{ version: "public", hash: "a".repeat(64) }],
		typeName: "Board",
		date: "2027-03-28",
		roles: ROLES,
		rootUrl: "https://minutes.example/root.pem",
	});

/** Signs as a browser and the server do together. */
async function signed(before: Uint8Array, role: number, name: string) {
	const { publicKey, privateKey } = generateKeyPairSync("ec", {
		namedCurve: "P-256",
	});
	const at = Temporal.Now.instant();
	const signer = {
		role: ROLES[role]!,
		name,
		at,
		timeZone: "Europe/Berlin",
		certificate: await certify(authority, { publicKey, name, at }),
		chain: authority.chain,
	};
	const data = await dataToSign(before, signer);
	// The server makes these bytes twice, some seconds apart.
	await new Promise((wake) => setTimeout(wake, 1100));
	expect(await dataToSign(before, signer)).toEqual(data);
	const signature = signWith("sha256", data, privateKey);
	return addSignature(before, signer, signature, timestampAuthority);
}

/** What stands in the fields of the page. */
const filled = async (copy: Uint8Array) => {
	const form = (await PDF.load(copy)).getForm()!;
	return ROLES.map(({ id }) => form.getTextField(`role-${id}`)!.getValue());
};

const timestampOf = (cms: Uint8Array) => {
	const signedData = new pkijs.SignedData({
		schema: pkijs.ContentInfo.fromBER(new Uint8Array(cms)).content,
	});
	const [info] = signedData.signerInfos;
	const [token] = info!.unsignedAttrs!.attributes[0]!.values;
	return {
		token: new Uint8Array(token.toBER()),
		value: new Uint8Array(info!.signature.valueBlock.valueHexView),
	};
};

describe("a copy signed with certificates", { timeout: 30_000 }, () => {
	it("keeps the published file and every signature, and OpenSSL accepts them all", async () => {
		const first = await start();
		expect((await readPdf(first)).text).toContain("Minute taker");
		const one = await signed(first, 0, "Ada Ädler Έλλη");
		expect(Buffer.from(one.subarray(0, first.length)).equals(first)).toBe(true);
		const two = await signed(one, 1, "Ben Брандт");
		const warn = vi.spyOn(console, "warn");
		const done = await finishCopy(two, {
			timestampAuthority,
			revocationProvider: {},
		});
		expect(warn).not.toHaveBeenCalled();
		expect(Buffer.from(done.subarray(0, two.length)).equals(two)).toBe(true);

		expect((await readPdf(done)).pages).toBe(2);
		const [ada, ben] = await filled(done);
		expect(ada).toMatch(/^Ada Ädler Έλλη, .* \(Europe\/Berlin\)$/);
		expect(ben).toMatch(/^Ben Брандт, /);

		const [chair, writer, seal] = signaturesIn(done);
		for (const signature of [chair!, writer!]) {
			expect(verifySignature(signature, test.root)).toMatchObject({
				valid: true,
			});
			const { token, value } = timestampOf(signature.cms);
			expect(verifyTimestamp(token, value, service)).toBe(true);
		}
		expect(verifyTimestamp(seal!.cms, seal!.covered, service)).toBe(true);
		// Another root does not know the signer.
		expect(verifySignature(chair!, makeAuthority().root).valid).toBe(false);
		// One changed byte breaks both signatures.
		const changed = new Uint8Array(done);
		changed[100]! ^= 1;
		for (const signature of signaturesIn(changed).slice(0, 2)) {
			expect(verifySignature(signature, test.root).valid).toBe(false);
		}
	});

	it("has a smaller text for a long name, and marks characters the font lacks", async () => {
		const copy = await signed(await start(), 0, `${"Long ".repeat(30)}名`);
		expect((await filled(copy))[0]).toMatch(/^Long Long .*Long \u{fffd}, /u);
	});

	it("is not signed when the library fails", async () => {
		await expect(
			dataToSign(new Uint8Array([1]), {} as never),
		).rejects.toThrow();
	});
});
