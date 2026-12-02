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
