/*
 * The deterministic clock of the tests. It lives in the SDK's testkit so plugins test with the same
 * clock; this module keeps the repository's test helpers importing it from one place.
 */
export { FakeClock } from "@tingbok/plugin-sdk/testing";
