import type { ComponentProps, Snippet } from "svelte";
import { render } from "svelte/server";
import { describe, expect, expectTypeOf, it } from "vitest";
import CtaMessage from "../../../../tests/fixtures/i18n/CtaMessage.svelte";
import { m } from "../../../../tests/fixtures/i18n/generated/messages.js";
import type Message from "./Message.svelte";

describe("Message on the server", () => {
	it("renders markup in the server output, without JavaScript", () => {
		const body = render(CtaMessage, {
			props: { locale: "de" },
		}).body.replaceAll(/<!--.*?-->/g, "");
		expect(body).toContain(
			'<a href="/docs">die <strong>Dokumentation</strong></a>',
		);
		expect(body).toContain('<button type="button">bitte um Hilfe</button>');
		expect(body).toContain("<br/>");
	});
});

describe("Message types", () => {
	type Cta = NonNullable<(typeof m.cta)["markup"]>;
	type Props = ComponentProps<typeof Message<{ url: string }, Cta>>;
	/** A stand-in snippet of the given type. */
	const tag = <T>() => (() => {}) as unknown as T;

	it("require a snippet for every tag and the message's inputs", () => {
		expectTypeOf<Props["link"]>().toEqualTypeOf<
			Snippet<[{ children: Snippet; options: { href: string } }]>
		>();
		expectTypeOf<Props["br"]>().toEqualTypeOf<
			Snippet<[{ options: Record<never, never> }]>
		>();
		const ok: Props = {
			message: m.cta,
			inputs: { url: "/" },
			link: tag<Props["link"]>(),
			b: tag<Props["b"]>(),
			button: tag<Props["button"]>(),
			br: tag<Props["br"]>(),
		};
		// @ts-expect-error: the link snippet is missing
		const missingSnippet: Props = {
			message: m.cta,
			inputs: { url: "/" },
			b: tag<Props["b"]>(),
			button: tag<Props["button"]>(),
			br: tag<Props["br"]>(),
		};
		// @ts-expect-error: the inputs are missing
		const missingInputs: Props = {
			message: m.cta,
			link: tag<Props["link"]>(),
			b: tag<Props["b"]>(),
			button: tag<Props["button"]>(),
			br: tag<Props["br"]>(),
		};
		expect([ok, missingSnippet, missingInputs]).toHaveLength(3);
	});
});
