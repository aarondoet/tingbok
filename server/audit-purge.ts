import { runAuditPurge } from "#lib/server/audit/purge-command.ts";
import { cliConfig } from "./cli.ts";

/**
 * `node build/audit-purge.js [--older-than-days N]`: deletes old audit entries as the audit purge
 * login; without the option, `AUDIT_RETENTION_DAYS` gives the age.
 */
process.exitCode = await runAuditPurge(cliConfig(), process.argv.slice(2));
