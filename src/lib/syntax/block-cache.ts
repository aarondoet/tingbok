/**
 * The block cache of a document session (SPEC §4.11, "Per block"). It holds the syntactic parse of
 * each agenda block of the session's current text, and nothing else: after every split, entries
 * whose key no longer occurs in the text are dropped, so memory follows the current document, not
 * its history. An entry is keyed by a 128-bit hash of the block's text together with the
 * fingerprint of the syntax registry; a change of the fingerprint clears the cache.
 *
 * The hash is synchronous and non-cryptographic (cyrb128): a collision could only show a wrong
 * parse in the session whose text caused it, and publishing never reads the cache. Sessions never
 * share a cache, so it needs no invalidation on the bus (SPEC §3.5). Pure: no I/O, no globals.
 */

/**
 * A synchronous, non-cryptographic 128-bit hash of a string (cyrb128), as 32 lowercase hex
 * digits. Deterministic and isomorphic.
 */
export function hash128(text: string): string {
	let h1 = 1779033703;
	let h2 = 3144134277;
	let h3 = 1013904242;
	let h4 = 2773480762;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		h1 = h2 ^ Math.imul(h1 ^ code, 597399067);
		h2 = h3 ^ Math.imul(h2 ^ code, 2869860233);
		h3 = h4 ^ Math.imul(h3 ^ code, 951274213);
		h4 = h1 ^ Math.imul(h4 ^ code, 2716044179);
	}
	h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
	h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
	h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
	h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
	return [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1]
		.map((word) => (word >>> 0).toString(16).padStart(8, "0"))
		.join("");
}

/** The key of a block: its text hashed together with the registry fingerprint. */
function keyOf(fingerprint: string, text: string): string {
	return `${hash128(fingerprint)}:${hash128(text)}`;
}

/**
 * The per-session cache of block parses. `T` is whatever one block's syntactic parse produces.
 * `resolve` computes an entry only on a miss, so the number of computations is observable.
 */
export class BlockCache<T> {
	#fingerprint: string;
	readonly #entries = new Map<string, T>();

	constructor(fingerprint: string) {
		this.#fingerprint = fingerprint;
	}

	/** The number of entries; after `retain`, one per distinct block text of the current document. */
	get size(): number {
		return this.#entries.size;
	}

	/**
	 * Sets the registry fingerprint. A different fingerprint clears every entry, because each entry
	 * was parsed under the old registry.
	 */
	setFingerprint(fingerprint: string): void {
		if (fingerprint !== this.#fingerprint) {
			this.#fingerprint = fingerprint;
			this.#entries.clear();
		}
	}

	/** The cached parse of a block text, or `undefined` on a miss. */
	get(text: string): T | undefined {
		return this.#entries.get(keyOf(this.#fingerprint, text));
	}

	/** Stores the parse of a block text, replacing any earlier one. */
	set(text: string, value: T): void {
		this.#entries.set(keyOf(this.#fingerprint, text), value);
	}

	/** Drops every entry whose block text is not among `texts` (the current document's blocks). */
	retain(texts: readonly string[]): void {
		const keep = new Set(texts.map((text) => keyOf(this.#fingerprint, text)));
		for (const key of this.#entries.keys()) {
			if (!keep.has(key)) {
				this.#entries.delete(key);
			}
		}
	}
}
