/**
 * Message references and the `Message` component for markup messages:
 *
 * ```svelte
 * <Message message={m.cta} inputs={{ url: "/docs" }}>
 *   {#snippet link({ children, options })}<a href={options.href}>{@render children()}</a>{/snippet}
 * </Message>
 * ```
 */
export { default as Message } from "./Message.svelte";
export type {
	CallOptions,
	I18nKey,
	MarkupPart,
	MarkupSchema,
	Msg,
	Part,
} from "./types.ts";
export { messageByKey, setContextProvider } from "./runtime.ts";
export type { I18nContext } from "./runtime.ts";
export { toTree } from "./tree.ts";
export type { MarkupNode, Node } from "./tree.ts";
