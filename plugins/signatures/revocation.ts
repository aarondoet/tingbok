/*
 * The revocation lists that go into a finished PDF, so that its timestamps can still be checked when their certificates
 * have expired. A list that cannot be fetched is left out: the signatures are valid without it.
 */
import type { RevocationProvider } from "@libpdf/core";
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import * as pkijs from "pkijs";

const DISTRIBUTION_POINTS = "2.5.29.31";
/** The kind of a general name that holds an address. */
const ADDRESS = 6;

/** Where the list of a certificate is, in the order it names them. */
export function listAddresses(certificate: Uint8Array): string[] {
	const points = pkijs.Certificate.fromBER(
		new Uint8Array(certificate),
	).extensions?.find(({ extnID }) => extnID === DISTRIBUTION_POINTS)
		?.parsedValue as pkijs.CRLDistributionPoints | undefined;
	return (points?.distributionPoints ?? [])
		.flatMap(({ distributionPoint }) =>
			Array.isArray(distributionPoint) ? distributionPoint : [],
		)
		.filter(({ type }) => type === ADDRESS)
		.map(({ value }) => String(value));
}

export function createRevocation(
	http: OutboundHttp,
	log: (address: string, error: unknown) => void,
): RevocationProvider {
	const known = new Map<string, Promise<Uint8Array | null>>();
	const fetchList = async (address: string): Promise<Uint8Array | null> => {
		try {
			const response = await http.fetch(address, {
				headers: { "user-agent": "Tingbok" },
			});
			if (!response.ok) throw new Error(`Status ${response.status}`);
			const list = new Uint8Array(await response.arrayBuffer());
			pkijs.CertificateRevocationList.fromBER(list);
			return list;
		} catch (error) {
			log(address, error);
			return null;
		}
	};
	return {
		async getCRL(certificate) {
			for (const address of listAddresses(certificate)) {
				const asked = known.get(address) ?? fetchList(address);
				known.set(address, asked);
				const list = await asked;
				if (list !== null) return list;
			}
			return null;
		},
	};
}
