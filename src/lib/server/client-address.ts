/**
 * The address a request came from, for limits per caller. The adapter throws when the proxy's address header
 * (`ADDRESS_HEADER`) is absent, for example on a request that does not come through the proxy; a limit then
 * falls back to its shared counter instead of failing the request.
 */
export function clientAddressOf(
	getClientAddress: () => string,
): string | undefined {
	try {
		return getClientAddress();
	} catch {
		return undefined;
	}
}
