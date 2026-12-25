/**
 * The packages the component tests load in the browser, for Vite's `optimizeDeps.include`. A dependency found
 * only while the tests run (temporal-polyfill is loaded through a dynamic import) makes Vite bundle again and
 * reload the page, which fails the test files being imported at that moment. So the ones that most tests need
 * are named here.
 */
export const browserDependencies = [
	"temporal-polyfill",
	"tailwind-variants",
	"axe-core",
	"@aarondoet/svelte-enhanced-form",
	"@codemirror/autocomplete",
	"@codemirror/commands",
	"@codemirror/lang-markdown",
	"@codemirror/lint",
	"@codemirror/state",
	"@codemirror/view",
	"@tiptap/core",
	"@tiptap/pm/keymap",
	"@tiptap/pm/model",
	"@tiptap/pm/state",
	"@tiptap/pm/view",
	"@y/codemirror",
	"@y/protocols/awareness",
	"@y/y",
	"drizzle-orm/pg-core",
	"mdast-util-gfm-autolink-literal",
	"mdast-util-gfm-footnote",
	"mdast-util-gfm-strikethrough",
	"mdast-util-gfm-table",
	"micromark-extension-gfm-autolink-literal",
	"micromark-extension-gfm-footnote",
	"micromark-extension-gfm-strikethrough",
	"micromark-extension-gfm-table",
	"micromark-util-character",
	"micromark-util-symbol",
	"remark-frontmatter",
	"remark-parse",
	"remark-stringify",
	"semver",
	"unified",
	"valibot",
	"yaml",
];
