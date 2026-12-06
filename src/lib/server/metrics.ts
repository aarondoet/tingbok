/**
 * Metrics for scraping, in the Prometheus text format (0.0.4). Every instance reports its own
 * requests and process. The job counts come from the shared queue, so each instance reports the
 * same numbers there. The counters live in this process only: they describe the instance and
 * change no behaviour, so they are not shared state (SPEC §3.5). The bus reports its own health.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { BusMessageCount } from "./bus/stats.ts";
import type { Readiness } from "./readiness.ts";

type RequestCount = { route: string; status: number; count: number };
type RouteTime = { route: string; count: number; seconds: number };

const counts = new Map<string, RequestCount>();
const times = new Map<string, RouteTime>();

/** Counts one answered request by route pattern and status, and adds its duration. */
export function recordRequest(
	route: string,
	status: number,
	seconds: number,
): void {
	const key = `${route} ${status}`;
	const count = counts.get(key) ?? { route, status, count: 0 };
	count.count += 1;
	counts.set(key, count);
	const time = times.get(route) ?? { route, count: 0, seconds: 0 };
	time.count += 1;
	time.seconds += seconds;
	times.set(route, time);
}

/** Escapes a label value (backslash, quote and newline), as the text format requires. */
function label(value: string): string {
	return value
		.replaceAll("\\", "\\\\")
		.replaceAll('"', '\\"')
		.replaceAll("\n", "\\n");
}

type Sample = {
	labels?: Record<string, string>;
	value: number;
	/** The suffix of a summary's sample names: `_sum` or `_count`. */
	suffix?: "_sum" | "_count";
};
type Family = {
	name: string;
	type: "gauge" | "counter" | "summary";
	help: string;
	samples: Sample[];
};

function render(families: Family[]): string {
	const lines: string[] = [];
	for (const family of families) {
		if (family.samples.length === 0) continue;
		lines.push(`# HELP ${family.name} ${family.help}`);
		lines.push(`# TYPE ${family.name} ${family.type}`);
		for (const sample of family.samples) {
			const labels = Object.entries(sample.labels ?? {})
				.map(([key, value]) => `${key}="${label(value)}"`)
				.join(",");
			lines.push(
				`${family.name}${sample.suffix ?? ""}${labels ? `{${labels}}` : ""} ${sample.value}`,
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

export type MetricsInput = {
	version: string;
	uptimeSeconds: number;
	readiness: Readiness;
	/** Messages this process sent and received, by channel (`busMessageCounts()`). */
	busMessages?: readonly BusMessageCount[];
};

/** The text of `/metrics`: the build, the process, the readiness checks, the queue and the requests. */
export function renderMetrics({
	version,
	uptimeSeconds,
	readiness,
	busMessages = [],
}: MetricsInput): string {
	const { checks } = readiness;
	const queue = checks.jobs.status === "ok" ? checks.jobs : undefined;
	const bus = "reconnects" in checks.bus ? checks.bus : undefined;
	const requestCounts = [...counts.values()].sort(
		(a, b) => a.route.localeCompare(b.route) || a.status - b.status,
	);
	const requestTimes = [...times.values()].sort((a, b) =>
		a.route.localeCompare(b.route),
	);
	return render([
		{
			name: "tingbok_build_info",
			type: "gauge",
			help: "The running version, as a label.",
			samples: [{ labels: { version }, value: 1 }],
		},
		{
			name: "tingbok_process_uptime_seconds",
			type: "gauge",
			help: "Seconds since this process started.",
			samples: [{ value: uptimeSeconds }],
		},
		{
			name: "tingbok_ready",
			type: "gauge",
			help: "1 when this instance takes traffic (as /readyz), 0 otherwise.",
			samples: [{ value: readiness.status === "ready" ? 1 : 0 }],
		},
		{
			name: "tingbok_readiness_check",
			type: "gauge",
			help: "The status of each readiness check (1 for the current status).",
			samples: Object.entries(checks).map(([check, result]) => ({
				labels: { check, status: result.status },
				value: 1,
			})),
		},
		{
			name: "tingbok_jobs",
			type: "gauge",
			help: "Jobs in the shared queue, by state (the same on every instance).",
			samples: queue
				? [
						{ labels: { state: "queued" }, value: queue.queued },
						{ labels: { state: "active" }, value: queue.active },
						{ labels: { state: "dead" }, value: queue.dead },
					]
				: [],
		},
		{
			name: "tingbok_bus_reconnects_total",
			type: "counter",
			help: "Times this instance's bus connection was re-established.",
			samples: bus ? [{ value: bus.reconnects }] : [],
		},
		{
			name: "tingbok_bus_heartbeat_round_trip_seconds",
			type: "gauge",
			help: "Round trip of the last bus heartbeat.",
			samples:
				bus?.heartbeatRoundTripMs != null
					? [{ value: bus.heartbeatRoundTripMs / 1000 }]
					: [],
		},
		{
			name: "tingbok_bus_queue_usage",
			type: "gauge",
			help: "Share (0 to 1) of the database's notification queue in use.",
			samples: bus?.queueUsage != null ? [{ value: bus.queueUsage }] : [],
		},
		{
			name: "tingbok_bus_messages_total",
			type: "counter",
			help: "Bus messages this process published and received, by channel.",
			samples: busMessages.map(({ channel, direction, count }) => ({
				labels: { channel, direction },
				value: count,
			})),
		},
		{
			name: "tingbok_http_requests_total",
			type: "counter",
			help: "Requests answered by this process, by route pattern and status.",
			samples: requestCounts.map((entry) => ({
				labels: { route: entry.route, status: String(entry.status) },
				value: entry.count,
			})),
		},
		{
			name: "tingbok_http_request_duration_seconds",
			type: "summary",
			help: "Time to answer requests, by route pattern (sum and count).",
			samples: requestTimes.flatMap((entry) => [
				{
					labels: { route: entry.route },
					value: entry.seconds,
					suffix: "_sum" as const,
				},
				{
					labels: { route: entry.route },
					value: entry.count,
					suffix: "_count" as const,
				},
			]),
		},
	]);
}

/**
 * Whether a request's `Authorization` header carries the token, as `Bearer <token>` (the scheme in
 * any case). Both values are hashed first, so the comparison takes the same time for any length.
 */
export function bearerMatches(header: string | null, token: string): boolean {
	const presented = /^bearer +(.+)$/i.exec(header ?? "")?.[1];
	if (presented === undefined) return false;
	const digest = (text: string) => createHash("sha256").update(text).digest();
	return timingSafeEqual(digest(presented), digest(token));
}

/** Clears the request counters (tests only; a process keeps its counts until it ends). */
export function resetRequestMetrics(): void {
	counts.clear();
	times.clear();
}
