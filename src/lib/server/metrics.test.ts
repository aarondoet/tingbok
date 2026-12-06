import { beforeEach, describe, expect, it } from "vitest";
import {
	bearerMatches,
	recordRequest,
	renderMetrics,
	resetRequestMetrics,
} from "./metrics.ts";
import type { Readiness } from "./readiness.ts";

beforeEach(() => {
	resetRequestMetrics();
});

const ready = {
	status: "ready",
	checks: {
		database: { status: "ok" },
		schema: { status: "ok", version: 4, compatibleFrom: 0, code: 4 },
		jobs: { status: "ok", queued: 2, active: 1, dead: 0 },
		storage: { status: "ok", backend: "local" },
		bus: {
			status: "ok",
			reconnects: 2,
			queueUsage: 0.25,
			heartbeatRoundTripMs: 1.5,
		},
	},
} as Readiness;

describe("renderMetrics", () => {
	it("renders the build, the process, the checks, the queue and the requests in the text format", () => {
		recordRequest("/readyz", 200, 0.25);
		recordRequest("/protocols/[id]", 200, 0.5);
		recordRequest("/protocols/[id]", 200, 0.25);
		recordRequest("/protocols/[id]", 404, 0.1);
		expect(
			renderMetrics({
				version: "1.2.3",
				uptimeSeconds: 12.5,
				readiness: ready,
				busMessages: [
					{ channel: "cache", direction: "published", count: 3 },
					{ channel: "cache", direction: "received", count: 5 },
				],
			}),
		).toBe(
			`# HELP tingbok_build_info The running version, as a label.
# TYPE tingbok_build_info gauge
tingbok_build_info{version="1.2.3"} 1
# HELP tingbok_process_uptime_seconds Seconds since this process started.
# TYPE tingbok_process_uptime_seconds gauge
tingbok_process_uptime_seconds 12.5
# HELP tingbok_ready 1 when this instance takes traffic (as /readyz), 0 otherwise.
# TYPE tingbok_ready gauge
tingbok_ready 1
# HELP tingbok_readiness_check The status of each readiness check (1 for the current status).
# TYPE tingbok_readiness_check gauge
tingbok_readiness_check{check="database",status="ok"} 1
tingbok_readiness_check{check="schema",status="ok"} 1
tingbok_readiness_check{check="jobs",status="ok"} 1
tingbok_readiness_check{check="storage",status="ok"} 1
tingbok_readiness_check{check="bus",status="ok"} 1
# HELP tingbok_jobs Jobs in the shared queue, by state (the same on every instance).
# TYPE tingbok_jobs gauge
tingbok_jobs{state="queued"} 2
tingbok_jobs{state="active"} 1
tingbok_jobs{state="dead"} 0
# HELP tingbok_bus_reconnects_total Times this instance's bus connection was re-established.
# TYPE tingbok_bus_reconnects_total counter
tingbok_bus_reconnects_total 2
# HELP tingbok_bus_heartbeat_round_trip_seconds Round trip of the last bus heartbeat.
# TYPE tingbok_bus_heartbeat_round_trip_seconds gauge
tingbok_bus_heartbeat_round_trip_seconds 0.0015
# HELP tingbok_bus_queue_usage Share (0 to 1) of the database's notification queue in use.
# TYPE tingbok_bus_queue_usage gauge
tingbok_bus_queue_usage 0.25
# HELP tingbok_bus_messages_total Bus messages this process published and received, by channel.
# TYPE tingbok_bus_messages_total counter
tingbok_bus_messages_total{channel="cache",direction="published"} 3
tingbok_bus_messages_total{channel="cache",direction="received"} 5
# HELP tingbok_http_requests_total Requests answered by this process, by route pattern and status.
# TYPE tingbok_http_requests_total counter
tingbok_http_requests_total{route="/protocols/[id]",status="200"} 2
tingbok_http_requests_total{route="/protocols/[id]",status="404"} 1
tingbok_http_requests_total{route="/readyz",status="200"} 1
# HELP tingbok_http_request_duration_seconds Time to answer requests, by route pattern (sum and count).
# TYPE tingbok_http_request_duration_seconds summary
tingbok_http_request_duration_seconds_sum{route="/protocols/[id]"} 0.85
tingbok_http_request_duration_seconds_count{route="/protocols/[id]"} 3
tingbok_http_request_duration_seconds_sum{route="/readyz"} 0.25
tingbok_http_request_duration_seconds_count{route="/readyz"} 1
`,
		);
	});

	it("leaves out the bus series before the bus has started", () => {
		const text = renderMetrics({
			version: "1",
			uptimeSeconds: 1,
			readiness: {
				...ready,
				checks: { ...ready.checks, bus: { status: "unknown" } },
			} as Readiness,
		});
		expect(text).toContain(
			'tingbok_readiness_check{check="bus",status="unknown"} 1\n',
		);
		expect(text).not.toContain("tingbok_bus_reconnects_total");
	});

	it("omits the queue when it does not answer, and reports a not-ready instance as 0", () => {
		const text = renderMetrics({
			version: 'a"b\\c\nd',
			uptimeSeconds: 1,
			readiness: {
				status: "not-ready",
				checks: {
					database: { status: "ok" },
					schema: { status: "fail", reason: "migrations-pending" },
					jobs: { status: "fail" },
					storage: { status: "fail", backend: "local" },
					bus: {
						status: "fail",
						reconnects: 0,
						queueUsage: null,
						heartbeatRoundTripMs: null,
					},
				},
			} as Readiness,
		});
		expect(text).toContain('tingbok_build_info{version="a\\"b\\\\c\\nd"} 1\n');
		expect(text).toContain("tingbok_ready 0\n");
		expect(text).toContain(
			'tingbok_readiness_check{check="jobs",status="fail"} 1\n',
		);
		expect(text).not.toContain("tingbok_jobs");
		expect(text).toContain("tingbok_bus_reconnects_total 0\n");
		expect(text).not.toContain("tingbok_bus_queue_usage");
		expect(text).not.toContain("tingbok_bus_heartbeat_round_trip_seconds");
		expect(text).not.toContain("tingbok_bus_messages_total");
		expect(text).not.toContain("tingbok_http_requests_total");
		expect(text.endsWith("\n")).toBe(true);
	});
});

describe("bearerMatches", () => {
	it("accepts the token presented as a bearer credential, in any case of the scheme", () => {
		expect(bearerMatches("Bearer s3cret-token", "s3cret-token")).toBe(true);
		expect(bearerMatches("bearer s3cret-token", "s3cret-token")).toBe(true);
	});

	it("refuses a missing header, another scheme, a wrong or a prefix token", () => {
		expect(bearerMatches(null, "s3cret-token")).toBe(false);
		expect(bearerMatches("Basic s3cret-token", "s3cret-token")).toBe(false);
		expect(bearerMatches("Bearer wrong-token", "s3cret-token")).toBe(false);
		expect(bearerMatches("Bearer s3cret", "s3cret-token")).toBe(false);
		expect(bearerMatches("Bearer", "s3cret-token")).toBe(false);
	});
});
