import { describe, expect, it, vi } from "vitest";
import {
	deadLetterName,
	pgOptions,
	queueErrorListener,
	queueName,
} from "./boss.ts";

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
