import { describe, expect, it } from "vitest";
import { toast, toasts } from "./toast.svelte.ts";

describe("toast on the server", () => {
	it("does nothing, so no request's toast reaches another", () => {
		expect(toast("Saved.")).toBeTypeOf("number");
		expect(toasts).toEqual([]);
	});
});
