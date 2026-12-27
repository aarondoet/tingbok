import type { APIRequestContext } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * Where a form post may come from, on the built app: the check is the app's own (`src/lib/server/http/origin.ts`),
 * and a plugin's route without a sign-in also takes the forms of servers, which send no `Origin`.
 */
const HOOK = "/api/v1/plugins/fixture/sample/hook";
const FOREIGN = "https://elsewhere.example";

const post = (
	request: APIRequestContext,
	path: string,
	origin?: string,
	form: Record<string, string> = { command: "/todo" },
) =>
	request.post(path, {
		form,
		headers: origin === undefined ? {} : { origin },
		maxRedirects: 0,
	});

test.describe("form posts", () => {
	test("from another website or from nowhere are refused on the app's own routes", async ({
		request,
	}) => {
		for (const path of [
			"/",
			"/login",
			"/protocols/none/attachments",
			"/api/v1/protocols",
			"/api/v1/plugins/fixture/sample/signed-in",
			"/api/v1/plugins/fixture/sample/none",
			"/api/v1/plugins/fixture/none/hook",
		]) {
			for (const origin of [undefined, "null", FOREIGN]) {
				const response = await post(request, path, origin);
				expect(response.status(), `${path} from ${origin}`).toBe(403);
				expect(await response.text()).toContain("Cross-site POST form");
			}
		}
	});

	test("without an origin reach a plugin's public route, never as the signed-in user", async ({
		page,
		baseURL,
	}) => {
		const email = `form-origin-${crypto.randomUUID()}@example.org`;
		await upsertMockUser({ name: "Fiona Form", email });
		await signInAs(page, email);
		const answerTo = async (origin?: string) =>
			(await post(page.request, HOOK, origin)).json();
		expect(await answerTo()).toEqual({ command: "/todo", actor: "anonymous" });
		expect(await answerTo(new URL(baseURL!).origin)).toEqual({
			command: "/todo",
			actor: "user",
		});
		expect((await post(page.request, HOOK, FOREIGN)).status()).toBe(403);
		expect((await post(page.request, HOOK, "null")).status()).toBe(403);
	});

	test("above the limit of a plugin's route are refused", async ({
		request,
	}) => {
		const response = await post(request, HOOK, undefined, {
			command: "x".repeat(2000),
		});
		expect(response.status()).toBe(413);
		expect(await response.json()).toEqual({ code: "body-too-large" });
	});
});
