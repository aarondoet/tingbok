import { defineConfig } from "drizzle-kit";

/*
 * drizzle-kit generates the core migrations into drizzle/ from the schema index
 * (`npx drizzle-kit generate --name <short-name>`; see the add-migration skill). It needs no
 * database connection. Migrations are applied by the app itself (#lib/server/db/migrate.ts).
 */
export default defineConfig({
	dialect: "postgresql",
	schema: "./src/lib/server/db/schema/index.ts",
	out: "./drizzle",
});
