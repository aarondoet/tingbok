/*
 * The testkit (`@tingbok/plugin-sdk/testing`): a deterministic clock and an in-process host over a real
 * PostgreSQL, for plugin tests. The conformance suites and the Vite preset follow in this package.
 */
export { FakeClock } from "./clock.ts";
export {
	createTestHost,
	databaseFromEnv,
	type LogEntry,
	type RecordedEvent,
	type TestDatabaseConfig,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
} from "./host.ts";
