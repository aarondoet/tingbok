import { defineRelations } from "drizzle-orm";
import * as schema from "./schema/index.ts";

/** The core schema with its relations (RQBv2), for `db.query`. Relations are added per table. */
export const relations = defineRelations(schema);
