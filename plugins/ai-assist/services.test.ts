import type { OutboundHttp } from "@tingbok/plugin-sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { startAiService } from "../../tests/helpers/ai-service.ts";
import {
	type Access,
	addressOf,
	createService,
	HEAR_TIMEOUT_MS,
	WRITE_TIMEOUT_MS,
} from "./services.ts";

const ai = await startAiService();
afterAll(() => ai.close());

const timeouts: (number | undefined)[] = [];
const http = {
	fetch: (url: URL, { timeoutMs, ...init }: { timeoutMs?: number }) => {
		timeouts.push(timeoutMs);
		return fetch(url, init);
	},
} as unknown as OutboundHttp;
const service = (more: Partial<Access> = {}) =>
	createService(http, {
		address: ai.url,
		secret: "key",
		textModel: "writer",
		speechModel: "listener",
		...more,
	});
const PART = { bytes: new Uint8Array([1, 2, 3]), type: "audio/ogg" } as const;

beforeEach(() => {
	ai.asked.length = 0;
	ai.answers.length = 0;
	timeouts.length = 0;
});

describe("a service", () => {
	it("writes a text", async () => {
		const messages = [
			{ role: "system", content: "Rules" },
			{ role: "user", content: "Notes" },
		] as const;
		expect(await service().write(messages)).toBe("A text.");
		expect(ai.asked).toEqual([
			{
				...{ kind: "write", key: "key", model: "writer" },
				prompt: "Rules\n\nNotes",
			},
		]);
		expect(timeouts).toEqual([WRITE_TIMEOUT_MS]);
	});

	it("hears a part, with times where the model knows them", async () => {
		ai.hear = ({ format }) =>
			format === "verbose_json"
				? { text: "Hi.", segments: [{ start: 1.5, text: "Hi.", id: 0 }] }
				: 500;
		expect(await service({ secret: "" }).hear(PART)).toEqual({
			text: "Hi.",
			segments: [{ start: 1.5, text: "Hi." }],
		});
		expect(ai.asked).toEqual([
			{
				...{ kind: "hear", key: undefined, model: "listener" },
				...{ format: "verbose_json", type: "audio/ogg", bytes: PART.bytes },
			},
		]);
		expect(timeouts).toEqual([HEAR_TIMEOUT_MS]);
	});

	it("asks a model that knows no times for the text alone", async () => {
		ai.hear = ({ format }) => (format === "json" ? { text: "Hi." } : 400);
		expect(await service().hear(PART)).toEqual({ text: "Hi." });
		expect(
			ai.asked.map((entry) => entry.kind === "hear" && entry.format),
		).toEqual(["verbose_json", "json"]);
	});

	it("says what it did not understand", async () => {
		for (const body of ["<html>", '{"choices":[]}', "{}"]) {
			ai.answers.push({ status: 200, body });
			await expect(service().write([])).rejects.toMatchObject({
				refusal: { problem: "not-understood" },
			});
		}
		ai.answers.push({ status: 400 }, { status: 400 });
		await expect(service().hear(PART)).rejects.toMatchObject({
			refusal: { problem: "status-400" },
		});
	});

	it("checks the models it has", async () => {
		ai.hear = () => ({ text: "" });
		await service({ speechModel: "" }).check();
		expect(ai.asked.map(({ kind }) => kind)).toEqual(["write"]);
		await service({ textModel: "" }).check();
		const heard = ai.asked[1]!;
		expect(heard.kind === "hear" && heard.type).toBe("audio/wav");
		expect(ai.asked).toHaveLength(2);
	});
});

it("reads the address of a service", () => {
	expect(addressOf("https://ai.example.org/v1")).toBe(
		"https://ai.example.org/v1/",
	);
	expect(addressOf("http://ollama:11434/v1/?key=1#top")).toBe(
		"http://ollama:11434/v1/",
	);
	for (const wrong of [
		"ai",
		"ftp://ai.example.org",
		"https://name@ai.example.org",
		"https://:secret@ai.example.org",
	]) {
		expect(addressOf(wrong)).toBeUndefined();
	}
});
