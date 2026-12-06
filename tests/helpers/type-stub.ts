/**
 * A stand-in for an interface that type tests only call to check types: every method does
 * nothing. Handlers passed to it are never run, so their `expectTypeOf` checks are compile-time.
 */
export function typeStub<T extends object>(): T {
	return new Proxy({}, { get: () => () => undefined }) as T;
}
