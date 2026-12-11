/*
 * The testkit (`@tingbok/plugin-sdk/testing`): a deterministic clock and an in-process host over a real
 * PostgreSQL, for plugin tests, and the conformance checks every plugin passes. The Vite preset follows
 * in this package.
 */
export { FakeClock } from "./clock.ts";
export {
	type ConformanceCheck,
	type ConformanceOptions,
	conformanceChecks,
	type SyntaxHarness,
} from "./conformance.ts";
export {
	createTestHost,
	databaseFromEnv,
	type LogEntry,
	type RecordedEvent,
	type RecordedJob,
	type TestDatabaseConfig,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
	type TestProtocol,
} from "./host.ts";
