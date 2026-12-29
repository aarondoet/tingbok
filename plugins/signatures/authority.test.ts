import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	generateKeyPairSync,
	type KeyObject,
	sign,
	X509Certificate,
} from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
	certify,
	hasIssued,
	isValidAt,
	readAuthority,
	readPublicKey,
	readSignature,
} from "./authority.ts";
import {
	makeAuthority,
	type TestAuthority,
} from "./tests/helpers/authority.ts";

const pair = (namedCurve = "P-256") =>
	generateKeyPairSync("ec", { namedCurve });
const spki = (key: KeyObject) =>
	new Uint8Array(key.export({ format: "der", type: "spki" }));

let made: TestAuthority;
beforeAll(() => {
	made = makeAuthority();
});

describe("the secret of the operator", () => {
	it("holds a key and its certificates, up to the root", () => {
		const { chain, root, subject, notBefore, notAfter } = readAuthority(
			// As a file may hold it: with other line ends, and with text around the blocks.
			`Issuing\n${made.secret.replaceAll("\n", "\r\n")}`,
		);
		expect(chain).toHaveLength(2);
		expect(root.trim()).toBe(made.root.trim());
		expect(subject).toBe("CN=Board Issuing");
		expect(notBefore.until(notAfter).total("days")).toBe(30);
	});

	it.each(["en", "de"])(
		"is what the commands of the guide make (%s)",
		(locale) => {
			const guide = readFileSync(
				join(import.meta.dirname, "docs", locale, "signature-certificates.md"),
				"utf8",
			);
			const commands = /```sh\n(openssl [\s\S]+?)```/.exec(guide)![1]!;
			expect(commands).toContain(" -aes256");
			const cwd = mkdtempSync(join(tmpdir(), "signatures-guide-"));
			// Without the password, for which OpenSSL would ask.
			execFileSync("sh", ["-ec", commands.replace(" -aes256", "")], {
				cwd,
				stdio: "pipe",
			});
			const { chain, subject, root } = readAuthority(
				readFileSync(join(cwd, "signatures-ca.pem"), "utf8"),
			);
			expect(chain).toHaveLength(2);
			expect(subject).toBe("CN=Example Club Signatures");
			expect(root).toBe(readFileSync(join(cwd, "root.pem"), "utf8"));
		},
	);

	it("can be one certificate that signed itself", () => {
		const { key, root } = {
			key: made.key,
			root: execFileSync(
				"openssl",
				[
					"req",
					"-x509",
					"-key",
					join(made.folder, "issuing.key"),
					"-subj",
					"/CN=Alone",
				],
				{ encoding: "utf8" },
			),
		};
		expect(readAuthority(key + root).chain).toHaveLength(1);
	});

	it.each([
		["", "one private key and its certificates"],
		["root", "one private key and its certificates"],
		["key", "one private key and its certificates"],
	])("is not %s alone", (part, problem) => {
		const text = part === "" ? "" : made[part as "root" | "key"];
		expect(() => readAuthority(text)).toThrow(problem);
	});

	it("says what is wrong with it", () => {
		const { key, issuing, root } = made;
		const wrong = (text: string) => {
			try {
				readAuthority(text);
			} catch (error) {
				return (error as Error).message;
			}
			return "nothing";
		};
		const block = (label: string) =>
			`-----BEGIN ${label}-----\nAAAA\n-----END ${label}-----\n`;
		expect(wrong(key + block("CERTIFICATE"))).toContain("cannot be read");
		expect(wrong(block("PRIVATE KEY") + issuing + root)).toContain(
			"it has a password",
		);
		expect(wrong(makeAuthority().key + issuing + root)).toContain(
			"does not belong to the private key",
		);
		expect(wrong(key + issuing)).toContain("must follow each other");
		expect(wrong(key + issuing + makeAuthority().root)).toContain(
			"must follow each other",
		);
		for (const kind of ["weak", "ed"] as const) {
			expect(wrong(makeAuthority({ kind }).secret)).toContain("P-256, P-384");
		}
		const person = makeAuthority({ extensions: "basicConstraints=CA:FALSE" });
		expect(wrong(person.secret)).toContain("certificate authority");
	});

	it("is usable while there is time left for a signature", () => {
		const { notBefore, notAfter, ...rest } = readAuthority(made.secret);
		const valid = (at: Temporal.Instant) =>
			isValidAt({ ...rest, notBefore, notAfter }, at);
		expect(valid(notBefore)).toBe(true);
		expect(valid(notBefore.subtract({ seconds: 1 }))).toBe(false);
		expect(valid(notAfter.subtract({ minutes: 10 }))).toBe(true);
		expect(valid(notAfter.subtract({ minutes: 9 }))).toBe(false);
	});
});

describe("the certificate of a signature", () => {
	it.each(["ec", "ec384", "rsa"] as const)(
		"is accepted by OpenSSL when the authority has a key of the kind %s",
		async (kind) => {
			const own = makeAuthority({ kind });
			const authority = readAuthority(own.secret);
			const { publicKey } = pair();
			const at = Temporal.Now.instant();
			const der = await certify(authority, { publicKey, name: "Ада Ä", at });
			const certificate = new X509Certificate(der);
			expect(certificate.subject).toBe("CN=Ада Ä");
			expect(certificate.ca).toBe(false);
			expect(certificate.publicKey.equals(publicKey)).toBe(true);
			expect(hasIssued(authority, der)).toBe(true);
			expect(hasIssued(readAuthority(made.secret), der)).toBe(false);
			const minutes =
				(certificate.validToDate.getTime() -
					certificate.validFromDate.getTime()) /
				60_000;
			expect(minutes).toBe(11);
			writeFileSync(join(own.folder, "one.pem"), certificate.toString());
			const text = execFileSync(
				"openssl",
				[
					"verify",
					"-x509_strict",
					"-CAfile",
					"root.pem",
					"-untrusted",
					"issuing.pem",
					"one.pem",
				],
				{ cwd: own.folder, encoding: "utf8" },
			);
			expect(text).toContain("one.pem: OK");
			const shown = execFileSync(
				"openssl",
				["x509", "-in", "one.pem", "-noout", "-text"],
				{ cwd: own.folder, encoding: "utf8" },
			);
			expect(shown).toMatch(/Digital Signature, Non Repudiation/);
			// Nobody publishes whether it was revoked (RFC 9608).
			expect(shown).toMatch(/2\.5\.29\.56|No Revocation Available/i);
		},
	);

	it("works for an authority that does not name its own key", async () => {
		const own = makeAuthority({
			extensions:
				"basicConstraints=critical,CA:TRUE\nsubjectKeyIdentifier=none",
		});
		const authority = readAuthority(own.secret);
		const { publicKey } = pair();
		const der = await certify(authority, {
			publicKey,
			name: "Ada",
			at: Temporal.Now.instant(),
		});
		expect(hasIssued(authority, der)).toBe(true);
	});
});

describe("what a browser sends", () => {
	it("is a key on P-256", () => {
		const { publicKey } = pair();
		expect(readPublicKey(spki(publicKey))?.equals(publicKey)).toBe(true);
		expect(readPublicKey(spki(pair("P-384").publicKey))).toBeUndefined();
		expect(readPublicKey(new Uint8Array([1, 2]))).toBeUndefined();
	});

	it("is the signature of that key", async () => {
		const { publicKey, privateKey } = pair();
		const der = await certify(readAuthority(made.secret), {
			publicKey,
			name: "Ada",
			at: Temporal.Now.instant(),
		});
		const data = new Uint8Array([1, 2, 3]);
		const signed = (key: KeyObject) =>
			new Uint8Array(sign("sha256", data, { key, dsaEncoding: "ieee-p1363" }));
		// In DER: a sequence.
		expect(readSignature(der, data, signed(privateKey))![0]).toBe(0x30);
		expect(readSignature(der, data, signed(pair().privateKey))).toBeUndefined();
		expect(readSignature(der, data, new Uint8Array())).toBeUndefined();
	});
});
