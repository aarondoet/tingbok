/** The close codes of the app's WebSockets (RFC 6455). A client reconnects after `draining`, `failure` and `busy`. */
export const CLOSE = {
	normal: 1000,
	draining: 1001,
	protocol: 1002,
	binary: 1003,
	policy: 1008,
	failure: 1011,
	busy: 1013,
} as const;
