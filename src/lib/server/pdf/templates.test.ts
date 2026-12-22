import { beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeSvg } from "../seo/svg.ts";
import { sanitizedSvgBody } from "./templates.ts";

vi.mock("../seo/svg.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../seo/svg.ts")>()),
	sanitizeSvg: vi.fn(),
}));

/** The body of an upload as the stream delivers it: one chunk. */
async function* bodyOf(text: string): AsyncGenerator<Uint8Array> {
	yield new TextEncoder().encode(text);
}

async function collect(
	generator: AsyncGenerator<Uint8Array>,
): Promise<string[]> {
	const parts: string[] = [];
	for await (const part of generator)
		parts.push(new TextDecoder().decode(part));
	return parts;
}

describe("sanitizedSvgBody", () => {
	beforeEach(() => {
		vi.mocked(sanitizeSvg).mockReset();
	});

	it("passes the SVG text through the sanitiser and yields what it returns", async () => {
		vi.mocked(sanitizeSvg).mockReturnValue("<svg></svg>");
		expect(await collect(sanitizedSvgBody(bodyOf("<svg></svg>")))).toEqual([
			"<svg></svg>",
		]);
		expect(sanitizeSvg).toHaveBeenCalledWith("<svg></svg>");
	});

	it("passes an error that is not a refusal of the sanitiser on: a fault is not a client error", async () => {
		vi.mocked(sanitizeSvg).mockImplementation(() => {
			throw new Error("sanitiser fault");
		});
		await expect(
			collect(sanitizedSvgBody(bodyOf("<svg></svg>"))),
		).rejects.toThrow("sanitiser fault");
	});
});
