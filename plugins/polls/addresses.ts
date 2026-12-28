/* The text field for mail addresses: one per line, `anna@example.org` or `Anna Example <anna@example.org>`. */

export interface TypedAddress {
	address: string;
	name?: string;
}

const LINE = /^(?:(?<name>[^<>]*)<(?<named>[^<>]+)>|(?<bare>[^<>]+))$/;
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the field says: its addresses, or the first line that is none. */
export function readAddresses(
	text: string,
): { addresses: TypedAddress[] } | { wrong: string } {
	const addresses: TypedAddress[] = [];
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (line === "") continue;
		const { name = "", named, bare } = LINE.exec(line)?.groups ?? {};
		const address = (named ?? bare ?? "").trim();
		if (!ADDRESS.test(address)) return { wrong: line };
		const given = name.trim().replace(/^"(.*)"$/, "$1");
		addresses.push({ address, ...(given === "" ? {} : { name: given }) });
	}
	return { addresses };
}
