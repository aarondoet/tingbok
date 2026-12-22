/** The plugin's English messages, merged from its topic files, for tests that build the generated module from them. */
const files = import.meta.glob<Record<string, string | { message: string }>>(
	"./en/**/*.json",
	{ eager: true, import: "default" },
);
export default Object.assign({}, ...Object.values(files)) as Record<
	string,
	string | { message: string }
>;
