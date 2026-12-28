/* The text field for invited addresses: one per line, `anna@example.org` or `Anna Example <anna@example.org>`. */

/** An address with the name given for it. */
export interface TypedAddress {
	address: string;
	name?: string;
}

/** One entry: up to a line break, comma or semicolon outside quotes. */
const ENTRY = /(?:"[^"\n]*"|[^\n,;])+/g;
const LINE = /^(?:(?<name>[^<>]*)<(?<named>[^<>]+)>|(?<bare>[^<>]+))$/;

/** What a text field says: its addresses, or the first line that is none. */
export function readAddresses(
	text: string,
): { addresses: TypedAddress[] } | { wrong: string } {
	const addresses: TypedAddress[] = [];
	for (const [raw] of text.matchAll(ENTRY)) {
		const line = raw.trim();
		if (line === "") continue;
		const { name, named, bare } = LINE.exec(line)?.groups ?? {};
		const address = (named ?? bare ?? "").trim();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { wrong: line };
		const given = name?.trim().replace(/^"(.*)"$/, "$1");
		addresses.push({ address, ...(given ? { name: given } : {}) });
	}
	return { addresses };
}
