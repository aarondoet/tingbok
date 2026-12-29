import { randomUUID } from "node:crypto";
import { DATE, publishDraft } from "../../../../tests/e2e/draft.ts";
import { ownAppTest } from "../../../../tests/e2e/own-app.ts";
import { expect } from "../../../../tests/e2e/test.ts";
import { signInAs, upsertMockUser } from "../../../../tests/helpers/login.ts";
import { startTimestampServer } from "../../../../tests/helpers/timestamp-server.ts";
import {
	makeAuthority,
	makeTimestampService,
	signaturesIn,
	verifySignature,
} from "../helpers/authority.ts";
import {
	addGroup,
	addType,
	compileMinutes,
	hasPeople,
	sign,
} from "../../../../tests/e2e/signing.ts";

/*
 * The operator gave the instance an authority and a timestamp service. A meeting type then asks for signatures with
 * certificates: the browser signs with a key of its own, and OpenSSL accepts the PDF. The instance is the test's own.
 */
const TIME_PORT = 5080 + Number(process.env["TEST_PARALLEL_INDEX"] ?? 0);
const authority = makeAuthority();
const test = ownAppTest(5000, {
	SIGNATURES_CA: authority.secret,
	SIGNATURES_TIMESTAMP_URL: `http://127.0.0.1:${TIME_PORT}/tsa`,
	SIGNATURES_ALLOW_PRIVATE: "http://127.0.0.1",
});
test.use({ actionTimeout: 15_000 });

test("a protocol is signed with a certificate that the browser's key got", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(300_000);
	const time = await startTimestampServer(makeTimestampService().answer, {
		port: TIME_PORT,
	});
	try {
		const suffix = randomUUID().slice(0, 8);
		const chair = `Ada Ädler ${suffix}`;
		const mail = `ada-${suffix}@example.org`;
		await upsertMockUser({ name: chair, email: mail, groups: ["admin"] });
		await signInAs(page, mail);
		const enabled = await page.request.get(
			"/test/plugin-pages?active=builtin:people,tingbok:signatures",
		);
		expect(enabled.status(), await enabled.text()).toBe(200);
		await hasPeople(page, gotoHydrated, [chair]);
		await addGroup(page, gotoHydrated, `Chairs ${suffix}`, chair);

		const typeId = await addType(page, `Board ${suffix}`, `c${suffix}`);
		await gotoHydrated(`/meeting-types/${typeId}`);
		const settings = page.getByRole("group", {
			name: "Signatures",
			exact: true,
		});
		await settings.getByRole("button", { name: "Add role" }).click();
		await settings
			.getByRole("textbox", { name: /^Name of role 1/ })
			.fill("Chair");
		await settings
			.getByRole("combobox", { name: /^Level of the signatures/ })
			.selectOption("Advanced electronic signature (certificate)");
		await expect(
			settings.getByText(/^The issuing certificate is valid until/),
		).toBeVisible();
		await expectAccessible();
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect(
			settings.getByText("The signatures were saved."),
		).toBeVisible();

		await compileMinutes(page, typeId);
		await publishDraft(page);
		const panel = page.getByRole("region", { name: "Signatures" });
		await expect(async () => {
			await page.reload();
			await expect(
				panel.getByRole("link", { name: "Sign in again" }),
			).toBeVisible({ timeout: 3_000 });
		}).toPass({ timeout: 30_000 });
		await sign(page, mail, "Chair");
		await expect(
			panel.getByText(/^These are advanced electronic signatures/),
		).toBeVisible();
		await expectAccessible();

		const href = await panel
			.getByRole("link", { name: "Signed PDF", exact: true })
			.getAttribute("href");
		const copy = await page.request.get(href!);
		expect(copy.status()).toBe(200);
		const [given, seal] = signaturesIn(new Uint8Array(await copy.body()));
		expect(seal).toBeDefined();
		const rootLink = await panel
			.getByRole("link", { name: "Root certificate" })
			.getAttribute("href");
		const root = await (await page.request.get(rootLink!)).text();
		expect(root.trim()).toBe(authority.root.trim());
		expect(verifySignature(given!, root)).toMatchObject({ valid: true });

		// Everybody who may read the protocol sees how to check it.
		await gotoHydrated(
			`/p/x/tingbok/signatures/protocol?slug=c${suffix}-${DATE}`,
		);
		await expect(
			page.getByText(/so a PDF reader can check them/),
		).toBeVisible();
		await expectAccessible();
	} finally {
		await time.close();
	}
});
