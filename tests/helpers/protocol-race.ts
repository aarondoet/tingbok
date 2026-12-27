import type { TestProtocol } from "@tingbok/plugin-sdk/testing";

/**
 * What `read` answers when a protocol of the test host is deleted while it runs: right before the last time
 * it looks the protocol up. A first run counts the lookups.
 */
export async function withoutAtLastLookup<T>(
	protocols: TestProtocol[],
	id: string,
	read: () => Promise<T>,
): Promise<T> {
	const find = Array.prototype.find;
	let lookups = 0;
	let last = Number.POSITIVE_INFINITY;
	protocols.find = function (this: TestProtocol[], ...args: unknown[]) {
		const found = find.apply(this, args as never) as TestProtocol | undefined;
		return found?.id === id && ++lookups >= last ? undefined : found;
	} as typeof protocols.find;
	try {
		await read();
		last = lookups;
		lookups = 0;
		return await read();
	} finally {
		// The array's own property hides the prototype's method.
		Reflect.deleteProperty(protocols, "find");
	}
}
