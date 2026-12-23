/* The data export's form. The client may import it, so it holds only Valibot schemas: no server imports. */
import * as v from "valibot";

/** Requesting an export takes no input. */
export const RequestExport = v.object({});
