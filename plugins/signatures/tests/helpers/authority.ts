/*
 * A certificate authority and a timestamp service made with OpenSSL, and checks of a signed PDF with it. The guide
 * tells operators to make their authority with the same commands, so the tests prove those as well.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = () => mkdtempSync(join(tmpdir(), "signatures-ca-"));
const openssl = (cwd: string, ...args: string[]) =>
	execFileSync("openssl", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });

const AUTHORITY = (path: number) =>
	[
		`basicConstraints=critical,CA:TRUE,pathlen:${path}`,
		"keyUsage=critical,keyCertSign,cRLSign",
		"subjectKeyIdentifier=hash",
	].join("\n");

export interface TestAuthority {
	folder: string;
	/** What the operator gives the instance. */
	secret: string;
	key: string;
	issuing: string;
	root: string;
}

const KEYS = {
	ec: ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"],
	ec384: ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-384"],
	rsa: ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"],
	weak: ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:1024"],
	ed: ["-algorithm", "ED25519"],
};

/** Makes a root and an issuing certificate. */
export function makeAuthority({
	kind = "ec",
	days = 30,
	extensions = AUTHORITY(0),
}: {
	kind?: keyof typeof KEYS;
	days?: number;
	extensions?: string;
} = {}): TestAuthority {
	const cwd = folder();
	const read = (name: string) => readFileSync(join(cwd, name), "utf8");
	openssl(cwd, "genpkey", ...KEYS.ec, "-out", "root.key");
	writeFileSync(join(cwd, "root.ext"), AUTHORITY(1));
	openssl(
		cwd,
		"req",
		"-new",
		"-key",
		"root.key",
		"-subj",
		"/CN=Board Root",
		"-out",
		"root.csr",
	);
	openssl(
		cwd,
		"x509",
		"-req",
		"-in",
		"root.csr",
		"-signkey",
		"root.key",
		"-days",
		"3650",
		"-extfile",
		"root.ext",
		"-out",
		"root.pem",
	);
	openssl(cwd, "genpkey", ...KEYS[kind], "-out", "issuing.key");
	writeFileSync(join(cwd, "issuing.ext"), extensions);
	openssl(
		cwd,
		"req",
		"-new",
		"-key",
		"issuing.key",
		"-subj",
		"/CN=Board Issuing",
		"-out",
		"issuing.csr",
	);
	openssl(
		cwd,
		"x509",
		"-req",
		"-in",
		"issuing.csr",
		"-CA",
		"root.pem",
		"-CAkey",
		"root.key",
		"-CAcreateserial",
		"-days",
		String(days),
		"-extfile",
		"issuing.ext",
		"-out",
		"issuing.pem",
	);
	const [key, issuing, root] = [
		read("issuing.key"),
		read("issuing.pem"),
		read("root.pem"),
	];
	return { folder: cwd, secret: key + issuing + root, key, issuing, root };
}

/** A list of an authority's root that revokes nothing, in DER. */
export function makeRevocationList({
	folder: cwd,
}: TestAuthority): Uint8Array<ArrayBuffer> {
	writeFileSync(join(cwd, "index.txt"), "");
	writeFileSync(
		join(cwd, "ca.cnf"),
		"[ca]\ndefault_ca = own\n[own]\ndatabase = index.txt\ndefault_md = sha256\n",
	);
	openssl(
		cwd,
		"ca",
		"-gencrl",
		"-config",
		"ca.cnf",
		"-cert",
		"root.pem",
		"-keyfile",
		"root.key",
		"-crldays",
		"30",
		"-out",
		"list.pem",
	);
	return new Uint8Array(
		openssl(cwd, "crl", "-in", "list.pem", "-outform", "DER"),
	);
}

/** Answers requests for timestamps, as the services on the internet do. */
export function makeTimestampService({ extensions = "" } = {}) {
	const cwd = folder();
	writeFileSync(
		join(cwd, "tsa.cnf"),
		`[tsa]
default_tsa = service
[service]
serial = ${join(cwd, "serial")}
signer_cert = ${join(cwd, "tsa.pem")}
signer_key = ${join(cwd, "tsa.key")}
certs = ${join(cwd, "tsa.pem")}
default_policy = 1.2.3.4.1
signer_digest = sha256
digests = sha256
accuracy = secs:1
`,
	);
	writeFileSync(join(cwd, "serial"), "01\n");
	openssl(cwd, "genpkey", ...KEYS.rsa, "-out", "tsa.key");
	openssl(
		cwd,
		"req",
		"-new",
		"-key",
		"tsa.key",
		"-subj",
		"/CN=Test Time",
		"-out",
		"tsa.csr",
	);
	writeFileSync(
		join(cwd, "tsa.ext"),
		`extendedKeyUsage=critical,timeStamping
keyUsage=critical,digitalSignature
subjectKeyIdentifier=hash
${extensions}
`,
	);
	openssl(
		cwd,
		"x509",
		"-req",
		"-in",
		"tsa.csr",
		"-signkey",
		"tsa.key",
		"-days",
		"30",
		"-extfile",
		"tsa.ext",
		"-out",
		"tsa.pem",
	);
	return {
		folder: cwd,
		certificate: join(cwd, "tsa.pem"),
		/** A request for a timestamp of some data. */
		query(data: Uint8Array): Uint8Array {
			writeFileSync(join(cwd, "data"), data);
			return openssl(cwd, "ts", "-query", "-data", "data", "-sha256", "-cert");
		},
		answer(query: Uint8Array): Uint8Array<ArrayBuffer> {
			writeFileSync(join(cwd, "query.tsq"), query);
			openssl(
				cwd,
				"ts",
				"-reply",
				"-config",
				"tsa.cnf",
				"-queryfile",
				"query.tsq",
				"-out",
				"reply.tsr",
			);
			return new Uint8Array(readFileSync(join(cwd, "reply.tsr")));
		},
	};
}
export type TestTimestampService = ReturnType<typeof makeTimestampService>;

/** The signatures of a PDF as they stand in it, in their order: what each covers, and its CMS in DER. */
export function signaturesIn(pdf: Uint8Array) {
	const text = Buffer.from(pdf).toString("latin1");
	const found = /\/ByteRange \[0 (\d+) +(\d+) +(\d+) *\]/g;
	return [...text.matchAll(found)].map(([, first, from, length]) => {
		const [one, two, three] = [Number(first), Number(from), Number(length)];
		// Between both parts stands the signature in hexadecimal, between angle brackets and filled up with zeros.
		const filled = Buffer.from(text.slice(one + 1, two - 1), "hex");
		// The length of the DER sequence: 0x30 0x82 and two bytes.
		return {
			covered: Buffer.concat([
				pdf.subarray(0, one),
				pdf.subarray(two, two + three),
			]),
			covers: two + three,
			cms: filled.subarray(0, 4 + filled.readUInt16BE(2)),
		};
	});
}

/** Checks a signature and its certificates up to the root with OpenSSL. Answers what it says. */
export function verifySignature(
	{ covered, cms }: { covered: Uint8Array; cms: Uint8Array },
	root: string,
): { valid: boolean; text: string } {
	const cwd = folder();
	writeFileSync(join(cwd, "root.pem"), root);
	writeFileSync(join(cwd, "covered"), covered);
	writeFileSync(join(cwd, "cms.der"), cms);
	const { status, stderr } = spawnSync(
		"openssl",
		[
			"cms",
			"-verify",
			"-binary",
			"-inform",
			"DER",
			"-in",
			"cms.der",
			"-content",
			"covered",
			"-CAfile",
			"root.pem",
			"-purpose",
			"any",
			"-out",
			"out",
		],
		{ cwd, encoding: "utf8" },
	);
	return { valid: status === 0, text: stderr };
}

/** Checks with OpenSSL that a timestamp (its token, in DER) is about some data. */
export function verifyTimestamp(
	token: Uint8Array,
	data: Uint8Array,
	{ certificate }: TestTimestampService,
): boolean {
	const cwd = folder();
	writeFileSync(join(cwd, "token.der"), token);
	writeFileSync(join(cwd, "data"), data);
	const { status } = spawnSync(
		"openssl",
		[
			"ts",
			"-verify",
			"-token_in",
			"-in",
			"token.der",
			"-data",
			"data",
			"-CAfile",
			certificate,
			"-partial_chain",
		],
		{ cwd },
	);
	return status === 0;
}
