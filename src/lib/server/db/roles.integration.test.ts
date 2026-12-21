import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configFor, useTestRole } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { pluginSchemaName, provisionPlugin } from "../../plugin-runtime/db.ts";
import {
	APP_PRIVILEGES,
	coreTables,
	migrateDatabase,
	type Privilege,
} from "./migrate.ts";

/*
 * The privilege audit (SPEC §12.3): every login of a deployment, read from the catalog, holds exactly
 * the grants its role is meant to have. The app login, the audit purge login and a plugin's login are
 * compared with the privilege map and the plugin contract. No login may be a superuser, create roles or
 * databases, bypass row security or replicate, and nothing may be granted through PUBLIC.
 */

/** A grant of one login, PUBLIC or the owner on a table, sequence or schema. */
type Grant = {
	grantee: string;
	schema: string;
	object: string;
	kind: "table" | "sequence" | "schema";
	privilege: string;
};

/** A folder holding one migration that creates the fixture plugin's table. */
function pluginMigrations(): string {
	const folder = mkdtempSync(join(tmpdir(), "tingbok-role-migrations-"));
	mkdirSync(join(folder, "20261221120000_roles"));
	writeFileSync(
		join(folder, "20261221120000_roles", "migration.sql"),
		"CREATE TABLE things (id integer PRIMARY KEY, title text NOT NULL);",
	);
	return folder;
}

const READ_WRITE: readonly Privilege[] = [
	"SELECT",
	"INSERT",
	"UPDATE",
	"DELETE",
];

describe("the privileges of every login", async () => {
	const database = await useTestDatabase();
	const app = await useTestRole(database);
	const purger = await useTestRole(database);
	const owner = database.env.DB_USER!;
	const config = configFor(database, {
		DB_USER: app.name,
		DB_PASSWORD: app.password,
		DB_MIGRATE_USER: owner,
		DB_MIGRATE_PASSWORD: database.env.DB_PASSWORD!,
		DB_AUDIT_PURGE_USER: purger.name,
		DB_AUDIT_PURGE_PASSWORD: purger.password,
	});
	await migrateDatabase(config.db);
	const pluginId = "fixture:roles" as const;
	const plugin = pluginSchemaName(pluginId);
	await provisionPlugin(config, pluginId, pluginMigrations());

	/** Every grant of the scratch database, read from the access-control lists of the catalog. */
	async function grants(): Promise<Grant[]> {
		// raw-sql: aclexplode reads every grant of the catalog, which no query builder exposes.
		return (await database.sql`
			SELECT coalesce(grantee.rolname, 'PUBLIC') AS grantee, n.nspname AS schema,
				c.relname AS object,
				CASE c.relkind WHEN 'S' THEN 'sequence' ELSE 'table' END AS kind,
				acl.privilege_type AS privilege
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
			LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
			WHERE c.relkind IN ('r', 'p', 'S', 'v')
			UNION ALL
			SELECT coalesce(grantee.rolname, 'PUBLIC'), n.nspname, n.nspname, 'schema', acl.privilege_type
			FROM pg_namespace n
			CROSS JOIN LATERAL aclexplode(n.nspacl) AS acl
			LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee`) as Grant[];
	}

	/** The grants of one login as `schema.object privilege`, sorted. */
	async function grantsOf(role: string): Promise<string[]> {
		return (await grants())
			.filter((grant) => grant.grantee === role)
			.map((grant) => `${grant.schema}.${grant.object} ${grant.privilege}`)
			.sort();
	}

	it("gives no login a superuser, role, database, row-security or replication attribute", async () => {
		// raw-sql: reads the login attributes of the catalog.
		const attributes = await database.sql`
			SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication
			FROM pg_roles WHERE rolname IN (${app.name}, ${purger.name}, ${plugin})`;
		expect(attributes).toHaveLength(3);
		for (const row of attributes) {
			expect(row, row.rolname as string).toMatchObject({
				rolsuper: false,
				rolcreaterole: false,
				rolcreatedb: false,
				rolbypassrls: false,
				rolreplication: false,
			});
		}
	});

	it("gives the app login exactly the privilege map on the core tables and their sequences", async () => {
		const all = await grants();
		const appGrants = all.filter((grant) => grant.grantee === app.name);
		const core = appGrants
			.filter((grant) => grant.schema === "public" && grant.kind !== "schema")
			.map((grant) => `${grant.object} ${grant.kind} ${grant.privilege}`);
		const expectedTables = coreTables().flatMap((table) =>
			(APP_PRIVILEGES[table] ?? READ_WRITE).map(
				(privilege) => `${table} table ${privilege}`,
			),
		);
		const sequences = (await database.sql`
			SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE c.relkind = 'S' AND n.nspname = 'public'`) as Array<{ relname: string }>;
		const expectedSequences = sequences.flatMap(({ relname }) => [
			`${relname} sequence SELECT`,
			`${relname} sequence USAGE`,
		]);
		expect(
			core.filter((grant) => !grant.includes(" sequence ")).sort(),
		).toEqual(expectedTables.sort());
		expect(core.filter((grant) => grant.includes(" sequence ")).sort()).toEqual(
			expectedSequences.sort(),
		);
		expect(sequences.length).toBeGreaterThan(0);
		expect(
			appGrants
				.filter((grant) => grant.kind === "schema")
				.map((g) => g.object)
				.sort(),
		).toEqual(["drizzle", plugin, "public"]);
		expect(
			await grantsOf(app.name).then((list) =>
				list.filter((grant) => grant.startsWith("drizzle.")),
			),
		).toEqual(["drizzle.__drizzle_migrations SELECT", "drizzle.drizzle USAGE"]);
	});

	it("gives the app login on a plugin's schema only what relays and drains its outbox and audit rows", async () => {
		const onPlugin = (await grants()).filter(
			(grant) => grant.grantee === app.name && grant.schema === plugin,
		);
		expect(
			onPlugin.map((grant) => `${grant.object} ${grant.privilege}`).sort(),
		).toEqual([
			"_audit DELETE",
			"_audit SELECT",
			"_outbox DELETE",
			"_outbox SELECT",
			"_outbox UPDATE",
			`${plugin} USAGE`,
		]);
	});

	it("gives the app login no grant on any other schema", async () => {
		const outside = (await grants()).filter(
			(grant) =>
				grant.grantee === app.name &&
				!["public", "drizzle", plugin].includes(grant.schema),
		);
		expect(outside).toEqual([]);
	});

	it("gives nothing through PUBLIC on a table, sequence or schema of the core or a plugin", async () => {
		const exposed = (await grants()).filter(
			(grant) =>
				grant.grantee === "PUBLIC" &&
				(grant.kind !== "schema" || grant.object !== "public") &&
				!["pg_catalog", "information_schema"].includes(grant.schema),
		);
		expect(exposed).toEqual([]);
	});

	it("gives the audit purge login only the audit tables it needs", async () => {
		expect(await grantsOf(purger.name)).toEqual([
			"public.audit_log DELETE",
			"public.audit_log INSERT",
			"public.audit_log SELECT",
			"public.audit_log_seq USAGE",
			"public.audit_purge_login SELECT",
			"public.public USAGE",
		]);
	});

	it("gives a plugin's login its own schema only: its tables, and the inserts of the host-managed outbox and audit", async () => {
		const own = await grantsOf(plugin);
		for (const grant of own) {
			expect(grant.startsWith(`${plugin}.`), grant).toBe(true);
		}
		expect(own).toEqual([
			`${plugin}._audit INSERT`,
			`${plugin}._migrations_id_seq SELECT`,
			`${plugin}._migrations_id_seq USAGE`,
			`${plugin}._outbox INSERT`,
			`${plugin}.${plugin} USAGE`,
			`${plugin}.things DELETE`,
			`${plugin}.things INSERT`,
			`${plugin}.things SELECT`,
			`${plugin}.things UPDATE`,
		]);
	});

	it("gives no login ownership of a core object or of a plugin's schema", async () => {
		// raw-sql: reads the owners of the schemas and relations of the scratch database.
		const owners = await database.sql`
			SELECT DISTINCT r.rolname AS owner
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			JOIN pg_roles r ON r.oid = c.relowner
			WHERE n.nspname IN ('public', 'drizzle', ${plugin})`;
		expect(owners).toEqual([{ owner }]);
		// The public schema belongs to pg_database_owner, which every login of the database owner's
		// group inherits from; nothing else owns a schema.
		const schemaOwners = await database.sql`
			SELECT n.nspname AS schema, r.rolname AS owner
			FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
			WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
			ORDER BY 1`;
		expect(schemaOwners).toEqual([
			{ schema: "drizzle", owner },
			{ schema: plugin, owner },
			{ schema: "public", owner: "pg_database_owner" },
		]);
	});

	it("refuses the app login a plugin's table, as the database itself does", async () => {
		// raw-sql: probes that the app login cannot read a plugin's table (the name is from the plugin id).
		await expect(
			app.sql.unsafe(`SELECT 1 FROM "${plugin}".things`),
		).rejects.toThrow(/permission denied/);
	});
});
