/*
 * The certificate authority of the instance. The operator gives it as one secret in PEM: the private key and the
 * certificate that issue, then the certificates above, up to the root. It certifies the key that a browser made for one
 * signature. Such a certificate is valid for minutes, so nobody ever has to revoke one.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { Integer, Null, OctetString, Utf8String } from "asn1js";
import {
	createHash,
	createPrivateKey,
	createPublicKey,
	type KeyObject,
	randomBytes,
	verify,
	webcrypto,
	X509Certificate,
} from "node:crypto";
import * as pkijs from "pkijs";
import { libraryTime } from "./times.ts";

/** How long the certificate of one signature is valid. */
const VALID_FOR = Temporal.Duration.from({ minutes: 10 });
/** The clock of the timestamp service may be behind. */
const LEEWAY = Temporal.Duration.from({ minutes: 1 });
const CURVES: Record<string, string> = {
	prime256v1: "P-256",
	secp384r1: "P-384",
};
const RSA_BITS = 2048;

const OID = {
	commonName: "2.5.4.3",
	subjectKeyIdentifier: "2.5.29.14",
	keyUsage: "2.5.29.15",
	authorityKeyIdentifier: "2.5.29.35",
	extendedKeyUsage: "2.5.29.37",
	/** RFC 9608: nobody publishes whether this certificate was revoked. */
	noRevocation: "2.5.29.56",
	/** RFC 9336: for signing documents. */
	documentSigning: "1.3.6.1.5.5.7.3.36",
};
/** The bits digitalSignature and nonRepudiation, in DER. */
const SIGNS_DOCUMENTS = Uint8Array.of(0x03, 0x02, 0x06, 0xc0);

export interface Authority {
	key: KeyObject;
	/** The issuing certificate first, the root last, in DER. */
	chain: Uint8Array<ArrayBuffer>[];
	/** The root in PEM, for those who check signatures. */
	root: string;
	subject: string;
	notBefore: Temporal.Instant;
	notAfter: Temporal.Instant;
}

const BLOCKS = /-----BEGIN ([A-Z ]+)-----[A-Za-z0-9+/=\s]+-----END \1-----/g;

const derOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
	new Uint8Array(bytes);

/** Reads the secret. Throws an error that says what is wrong with it, and never what it holds. */
export function readAuthority(pem: string): Authority {
	const blocks = [...pem.matchAll(BLOCKS)].map(([text, label]) => ({
		text,
		label: label!,
	}));
	const keys = blocks.filter(({ label }) => label.endsWith("PRIVATE KEY"));
	const certificates = blocks
		.filter(({ label }) => label === "CERTIFICATE")
		.map(({ text }) => {
			try {
				return new X509Certificate(text);
			} catch {
				throw new Error("a certificate cannot be read");
			}
		});
	const issuing = certificates[0];
	const root = certificates.at(-1);
	if (keys.length !== 1 || issuing === undefined || root === undefined) {
		throw new Error("it needs one private key and its certificates, in PEM");
	}
	let key: KeyObject;
	try {
		key = createPrivateKey(keys[0]!.text);
	} catch {
		throw new Error("the private key cannot be read, or it has a password");
	}
	const { namedCurve = "", modulusLength = 0 } = key.asymmetricKeyDetails!;
	if (!(namedCurve in CURVES) && modulusLength < RSA_BITS) {
		throw new Error("the private key must be P-256, P-384 or RSA (2048 bits)");
	}
	if (!issuing.checkPrivateKey(key)) {
		throw new Error("the first certificate does not belong to the private key");
	}
	for (const [index, certificate] of certificates.entries()) {
		const issuer = certificates[index + 1] ?? certificate;
		if (!certificate.ca) {
			throw new Error("a certificate is not one of a certificate authority");
		}
		if (
			!certificate.checkIssued(issuer) ||
			!certificate.verify(issuer.publicKey)
		) {
			throw new Error(
				"the certificates must follow each other, from the issuing one to the root",
			);
		}
	}
	return {
		key,
		chain: certificates.map(({ raw }) => derOf(raw)),
		root: root.toString(),
		subject: issuing.subject,
		notBefore: Temporal.Instant.fromEpochMilliseconds(
			Math.max(
				...certificates.map(({ validFromDate }) => validFromDate.getTime()),
			),
		),
		notAfter: Temporal.Instant.fromEpochMilliseconds(
			Math.min(...certificates.map(({ validToDate }) => validToDate.getTime())),
		),
	};
}

/** Whether the certificates are valid at a moment, with time left for the certificate of a signature. */
export const isValidAt = (
	{ notBefore, notAfter }: Authority,
	at: Temporal.Instant,
): boolean =>
	Temporal.Instant.compare(notBefore, at) <= 0 &&
	Temporal.Instant.compare(at.add(VALID_FOR), notAfter) <= 0;

/** The public key a browser sent (SPKI in DER). Undefined for anything but a key on P-256. */
export function readPublicKey(spki: Uint8Array): KeyObject | undefined {
	try {
		const key = createPublicKey({
			key: Buffer.from(spki),
			format: "der",
			type: "spki",
		});
		return key.asymmetricKeyDetails?.namedCurve === "prime256v1"
			? key
			: undefined;
	} catch {
		return undefined;
	}
}

/** Whether an authority made a certificate (in DER). */
export const hasIssued = (
	{ chain }: Pick<Authority, "chain">,
	certificate: Uint8Array,
): boolean =>
	new X509Certificate(certificate).verify(
		new X509Certificate(chain[0]!).publicKey,
	);

/**
 * The signature of a browser (its two numbers one after the other) as certificates and PDFs want it, in DER. Undefined
 * when it is not the signature of this data with the key of the certificate.
 */
export function readSignature(
	certificate: Uint8Array,
	data: Uint8Array,
	signature: Uint8Array<ArrayBuffer>,
): Uint8Array | undefined {
	const isRight = verify(
		"sha256",
		data,
		{
			key: new X509Certificate(certificate).publicKey,
			dsaEncoding: "ieee-p1363",
		},
		signature,
	);
	return isRight
		? new Uint8Array(pkijs.createCMSECDSASignature(signature.buffer))
		: undefined;
}

const engine = new pkijs.CryptoEngine({ crypto: webcrypto as Crypto });

const publicKeyInfo = (der: Uint8Array) =>
	pkijs.PublicKeyInfo.fromBER(derOf(der));

/** The identifier of a key: the SHA-1 of its bits (RFC 5280, 4.2.1.2). It protects nothing. */
const keyIdentifier = (info: pkijs.PublicKeyInfo): ArrayBuffer =>
	derOf(
		createHash("sha1")
			.update(info.subjectPublicKey.valueBlock.valueHexView)
			.digest(),
	).buffer;

/** The identifier a certificate names for its own key. */
const ownIdentifier = (certificate: pkijs.Certificate): ArrayBuffer => {
	const named = certificate.extensions?.find(
		({ extnID }) => extnID === OID.subjectKeyIdentifier,
	)?.parsedValue as OctetString | undefined;
	return named === undefined
		? keyIdentifier(certificate.subjectPublicKeyInfo)
		: derOf(named.valueBlock.valueHexView).buffer;
};

/** Certifies the key of one signature for a person, for some minutes from now. */
export async function certify(
	{ key, chain }: Authority,
	{
		publicKey,
		name,
		at,
	}: { publicKey: KeyObject; name: string; at: Temporal.Instant },
): Promise<Uint8Array<ArrayBuffer>> {
	const issuing = pkijs.Certificate.fromBER(chain[0]!);
	const info = publicKeyInfo(publicKey.export({ format: "der", type: "spki" }));
	const serial = randomBytes(16);
	// Positive, and never shorter than the others.
	serial[0] = (serial[0]! & 0x3f) | 0x40;
	const certificate = new pkijs.Certificate({
		version: 2,
		serialNumber: new Integer({ valueHex: derOf(serial).buffer }),
		issuer: issuing.subject,
		subject: new pkijs.RelativeDistinguishedNames({
			typesAndValues: [
				new pkijs.AttributeTypeAndValue({
					type: OID.commonName,
					value: new Utf8String({ value: name }),
				}),
			],
		}),
		notBefore: new pkijs.Time({ value: libraryTime(at.subtract(LEEWAY)) }),
		notAfter: new pkijs.Time({ value: libraryTime(at.add(VALID_FOR)) }),
		subjectPublicKeyInfo: info,
		extensions: [
			new pkijs.Extension({
				extnID: OID.keyUsage,
				critical: true,
				extnValue: SIGNS_DOCUMENTS.buffer,
			}),
			new pkijs.Extension({
				extnID: OID.extendedKeyUsage,
				extnValue: new pkijs.ExtKeyUsage({ keyPurposes: [OID.documentSigning] })
					.toSchema()
					.toBER(),
			}),
			new pkijs.Extension({
				extnID: OID.subjectKeyIdentifier,
				extnValue: new OctetString({ valueHex: keyIdentifier(info) }).toBER(),
			}),
			new pkijs.Extension({
				extnID: OID.authorityKeyIdentifier,
				extnValue: new pkijs.AuthorityKeyIdentifier({
					keyIdentifier: new OctetString({
						valueHex: ownIdentifier(issuing),
					}),
				})
					.toSchema()
					.toBER(),
			}),
			new pkijs.Extension({
				extnID: OID.noRevocation,
				extnValue: new Null().toBER(),
			}),
		],
	});
	const curve = key.asymmetricKeyDetails!.namedCurve;
	const signingKey = key.toCryptoKey(
		curve === undefined
			? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
			: { name: "ECDSA", namedCurve: CURVES[curve]! },
		false,
		["sign"],
	);
	await certificate.sign(signingKey as CryptoKey, "SHA-256", engine);
	return new Uint8Array(certificate.toSchema(true).toBER());
}
