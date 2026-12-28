import {
	PostgreSqlContainer,
	type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { type PostgresServer, serverFromEnv } from "./postgres-server.ts";

declare module "vitest" {
	interface ProvidedContext {
		postgres: PostgresServer;
	}
}

/** The PostgreSQL image the tests run against when no external database is configured. */
export const POSTGRES_IMAGE = "postgres:19";

/**
 * The connection limit of the test servers. PostgreSQL's default of 100 is too few for the
 * multi-instance layer, where several files run at once and each starts app instances with their
 * own pools and job-queue connections. The plugins' logins are refused first, because the last slots
 * are kept for superusers, and the driver then tries again after growing pauses of seconds.
 */
export const POSTGRES_MAX_CONNECTIONS = 1000;

/**
 * The server command of a Testcontainers `postgres:19`: the connection limit, and no waiting for the disk.
 * The data is thrown away after the run, so nothing is lost without `fsync`. With it, every commit waits while
 * the files of a scratch database are written or deleted: on a busy disk that took up to six seconds, longer than
 * the time a hook of a plugin has.
 */
export const POSTGRES_COMMAND = [
	"postgres",
	"-c",
	`max_connections=${POSTGRES_MAX_CONNECTIONS}`,
	"-c",
	"fsync=off",
];

/**
 * Integration tests run against a real PostgreSQL 19. With `DB_NAME` set, they use that server
 * through the same `DB_*` variables the app reads (the CI service container, or a local server);
 * the user needs `CREATEDB`, because every test file gets its own scratch database.
 * Without it, a Testcontainers `postgres:19` is started for the run and removed afterwards.
 */
export default async function setup(
	project: TestProject,
): Promise<() => Promise<void>> {
	const external = serverFromEnv(process.env);
	if (external) {
		project.provide("postgres", external);
		return async () => {};
	}
	const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
		POSTGRES_IMAGE,
	)
		.withCommand(POSTGRES_COMMAND)
		.withDatabase("postgres")
		.start();
	project.provide("postgres", {
		host: container.getHost(),
		port: container.getPort(),
		user: container.getUsername(),
		password: container.getPassword(),
		database: container.getDatabase(),
		ssl: false,
	});
	return async () => {
		await container.stop();
	};
}
