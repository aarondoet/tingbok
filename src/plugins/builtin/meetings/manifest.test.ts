import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

describe("the meetings manifest", () => {
	it("declares the meeting fence with the N namespace, assigned at the compile by the server", async () => {
		const { default: manifest } = await import("./manifest.ts");
		const syntax = manifest.syntax as unknown as {
			lang: string;
			identity: {
				namespace: string;
				activation: string;
				assign: (request: unknown) => Promise<string | undefined>;
			};
		};
		expect(syntax.lang).toBe("meeting");
		expect(syntax.identity.namespace).toBe("N");
		expect(syntax.identity.activation).toBe("compile");
		// The server registers the real handler; the manifest's answer is the fallback when it is not running.
		await expect(
			syntax.identity.assign({ kind: "block", lang: "meeting" }),
		).resolves.toBeUndefined();
	});

	it("takes an empty or an https default URL for a type, and nothing else", async () => {
		const { typeSettings } = await import("./manifest.ts");
		const v = await import("valibot");
		expect(v.parse(typeSettings, {}).defaultUrl).toBe("");
		expect(
			v.parse(typeSettings, { defaultUrl: "https://meet.example.org/x" })
				.defaultUrl,
		).toBe("https://meet.example.org/x");
		expect(
			v.safeParse(typeSettings, { defaultUrl: "http://meet.example.org" })
				.success,
		).toBe(false);
	});
});
