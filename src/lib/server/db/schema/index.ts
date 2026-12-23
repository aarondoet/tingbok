/*
 * The core schema: every core table, exported for Drizzle (queries and relations) and drizzle-kit
 * (migrations). Append-only: add new tables at the end.
 */
export * from "./schema-version.ts";
export * from "./instance-setting.ts";
export * from "./auth.ts";
export * from "./groups.ts";
export * from "./meeting-types.ts";
export * from "./audit.ts";
export * from "./stored-file.ts";
export * from "./rate-limit.ts";
export * from "./outbox.ts";
export * from "./plugin-setting.ts";
export * from "./plugin-state.ts";
export * from "./plugin-update-check.ts";
export * from "./protocol.ts";
export * from "./collab.ts";
export * from "./user-setting.ts";
export * from "./pdf-template.ts";
export * from "./plugin-file.ts";
export * from "./api-key.ts";
export * from "./webhook.ts";
export * from "./instance-export.ts";
