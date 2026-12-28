import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
	deadLetterName,
	failureOf,
	pgOptions,
	queueErrorListener,
	queueName,
	queueOptions,
	workOptions,
} from "./boss.ts";
import type { JobDefinition } from "./types.ts";

function definition(
	name: string,
	extra: Partial<JobDefinition> = {},
): JobDefinition {
	return {
		name,
		retry: { limit: 1, delaySeconds: 1, backoff: false },
		handler: async () => {},
		...extra,
	} as JobDefinition;
}

describe("workOptions", () => {
	it("polls the outbox queues every half second, so a burst of events is not paced at pg-boss's 2 s", () => {
		expect(
			workOptions(definition("core:outbox/deliver", { concurrency: 4 })),
		).toEqual({
			localConcurrency: 4,
			pollingIntervalSeconds: 0.5,
		});
		expect(workOptions(definition("core:outbox/dispatch"))).toEqual({
			localConcurrency: 1,
			pollingIntervalSeconds: 0.5,
		});
	});

	it("keeps pg-boss's base polling for every other queue", () => {
		const options = workOptions(
			definition("core:audit/purge", { concurrency: 2 }),
		);
		expect(options).toEqual({ localConcurrency: 2 });
		expect(options).not.toHaveProperty("pollingIntervalSeconds");
	});
});

describe("queueOptions", () => {
	it("leaves the time limits to pg-boss, unless a job sets its own", () => {
		const usual = queueOptions(definition("core:audit/purge"));
		expect(usual).not.toHaveProperty("expireInSeconds");
		expect(usual).not.toHaveProperty("heartbeatSeconds");
		expect(
			queueOptions(
				definition("core:export/run", {
					timeoutSeconds: 21_600,
					heartbeatSeconds: 60,
				}),
			),
		).toMatchObject({ expireInSeconds: 21_600, heartbeatSeconds: 60 });
	});
});

describe("queue names", () => {
	it("maps the namespace separator to a period, which pg-boss accepts", () => {
		expect(queueName("core:audit/purge")).toBe("core.audit/purge");
	});

	it("names the dead-letter queue of a job after the job's queue", () => {
		expect(deadLetterName("core:audit/purge")).toBe("core.audit/purge.dead");
	});
});

describe("pgOptions", () => {
	it("passes the app's connection options to pg-boss under its own names", () => {
		expect(
			pgOptions(
				{
					host: "db",
					port: 5432,
					database: "tingbok",
					username: "tingbok_app",
					password: "secret",
					ssl: false,
				},
				4,
			),
		).toEqual({
			host: "db",
			port: 5432,
			database: "tingbok",
			user: "tingbok_app",
			password: "secret",
			ssl: false,
			max: 4,
		});
	});
});

describe("failureOf", () => {
	it("keeps the error's name, message, code and stack", () => {
		const error = Object.assign(new TypeError("no such host"), {
			code: "ENOTFOUND",
			address: "10.0.0.1",
		});
		expect(failureOf(error)).toEqual({
			type: "TypeError",
			message: "no such host",
			code: "ENOTFOUND",
			stack: error.stack,
		});
	});

	it("leaves out the values a failed query was run with", () => {
		const cause = Object.assign(new Error("duplicate key"), {
			code: "23505",
			detail: "Key (email)=(ann@example.org) already exists.",
		});
		const error = new DrizzleQueryError(
			"insert into person values ($1)",
			["ann@example.org"],
			cause,
		);
		const logged = failureOf(error);
		expect(logged).toMatchObject({ message: "duplicate key", code: "23505" });
		expect(JSON.stringify(logged)).not.toContain("ann@example.org");
	});

	it("takes anything that was thrown", () => {
		expect(failureOf("stopped")).toEqual({ message: "stopped" });
		const bare = new Error("no trace");
		delete bare.stack;
		expect(failureOf(bare)).toEqual({ type: "Error", message: "no trace" });
	});
});

describe("queueErrorListener", () => {
	it("logs an error of the queue without its stack in the message", () => {
		const log = { error: vi.fn() };
		const failure = new Error("connection reset");
		queueErrorListener(log)(failure);
		expect(log.error).toHaveBeenCalledWith(
			{ err: failure },
			"The job queue reported an error",
		);
	});
});
