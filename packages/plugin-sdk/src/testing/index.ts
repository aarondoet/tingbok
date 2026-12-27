/*
 * The testkit (`@tingbok/plugin-sdk/testing`): a deterministic clock and an in-process host over a real
 * PostgreSQL, for plugin tests, the conformance checks every plugin passes, the checks of its datasets,
 * and in-process fakes of the services plugins talk to (a printer, a CalDAV server, a mail server and a
 * BigBlueButton server). The Vite preset follows in this package.
 */
export type { ActorRef } from "../runtime/acting.ts";
export { FakeClock } from "./clock.ts";
export {
	type ConformanceCheck,
	type ConformanceOptions,
	conformanceChecks,
	type SyntaxHarness,
} from "./conformance.ts";
export {
	type DatasetCheckOptions,
	type DatasetSeed,
	datasetChecks,
} from "./datasets.ts";
export {
	createTestHost,
	databaseFromEnv,
	type LogEntry,
	type RecordedEvent,
	type RecordedJob,
	type TestAttachment,
	type TestRule,
	type RecordedLiveChange,
	type RecordedRuleStart,
	type TestDatabaseConfig,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
	type TestProtocol,
	type TestLiveTopic,
	type TestView,
} from "./host.ts";
export {
	type FakeBigBlueButton,
	type FakeBigBlueButtonMode,
	type FakeBigBlueButtonOptions,
	type RecordedBigBlueButtonCall,
	startFakeBigBlueButton,
} from "./fake-bigbluebutton.ts";
export {
	type FakeCaldav,
	type FakeCaldavOptions,
	type RecordedRequest,
	startFakeCaldav,
	type StoredObject,
} from "./fake-caldav.ts";
export {
	type FakeMail,
	type FakeMailServer,
	startFakeMail,
} from "./fake-mail.ts";
export {
	type FakePrinter,
	type FakePrinterMode,
	type ReceivedJob,
	startFakePrinter,
} from "./fake-printer.ts";
