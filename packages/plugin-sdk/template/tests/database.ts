import { PostgreSqlContainer } from "@testcontainers/postgresql";

/**
 * The database of the test run. With `DB_NAME` set, the `DB_*` variables name a throwaway database
 * whose user may create roles and schemas. Without it, a PostgreSQL container is started (Docker).
 */
export default async function setup() {
	if (process.env.DB_NAME) return;
	const container = await new PostgreSqlContainer("postgres:19").start();
	Object.assign(process.env, {
		DB_HOST: container.getHost(),
		DB_PORT: String(container.getPort()),
		DB_NAME: container.getDatabase(),
		DB_USER: container.getUsername(),
		DB_PASSWORD: container.getPassword(),
		DB_SSL: "off",
	});
	return async () => {
		await container.stop();
	};
}
