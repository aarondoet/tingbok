import * as v from "valibot";
import { LayoutChoice } from "#lib/editor/preview/layout.ts";

/** The layout switcher's command: one of the five layouts, checked by the schema. */
export const SetProtocolLayout = v.object({ layout: LayoutChoice });
