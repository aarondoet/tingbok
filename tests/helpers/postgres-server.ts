/** Where the test PostgreSQL server is: the maintenance database scratch databases are created from. */
export type PostgresServer = {
	host: string;
	port: number;
	user: string;
	password: string;
	database: string;
	ssl: false | "require";
};

/**
 * Reads an external test server from the app's `DB_*` variables, or returns undefined when
 * `DB_NAME` is not set. Defaults follow the app: `localhost`, `5432`, `DB_SSL=off`. `DB_SSL=verify`
 * is not supported for tests (a test server has no verifiable certificate).
 */
export function serverFromEnv(
	env: Record<string, string | undefined>,
): PostgresServer | undefined {
	if (!env.DB_NAME) return undefined;
	if (!env.DB_USER)
		throw new Error(
			"DB_USER is required when DB_NAME selects an external test database",
		);
	const ssl = env.DB_SSL ?? "off";
	if (ssl !== "off" && ssl !== "no-verify") {
		throw new Error(
			`DB_SSL must be "off" or "no-verify" for the test database, got "${ssl}"`,
		);
	}
	return {
		host: env.DB_HOST || "localhost",
		port: Number(env.DB_PORT || 5432),
		user: env.DB_USER,
		password: env.DB_PASSWORD ?? "",
		database: env.DB_NAME,
		ssl: ssl === "off" ? false : "require",
	};
}
