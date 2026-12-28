/*
 * Programs that a plugin needs at run time and that cannot be bundled, such as a converter. The plugin's
 * package.json pins each one (`tingbokPlugin.binaries`): for every platform the address of a release archive, its
 * SHA-256 digest and the file in it. The host fetches them when it is built or developed with the plugin, so an image
 * holds a program only when it holds the plugin. Nothing is fetched while the app runs.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

/** Where a program comes from on one platform. */
export type BinarySource = {
	/** An `https:` address of a `.tar.gz` archive that never changes. */
	url: string;
	/** The SHA-256 digest of the archive, in hexadecimal digits. */
	sha256: string;
	/** The program's path in the archive. */
	file: string;
};

/** The programs of a plugin by name, each by platform (`linux-x64`, `linux-arm64`). */
export type PluginBinaries = Readonly<
	Record<string, Readonly<Record<string, BinarySource>>>
>;

const NAME = /^[a-z][a-z0-9-]*$/;
const PLATFORM = /^[a-z0-9]+-[a-z0-9]+$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** How long one download may take. */
const DOWNLOAD_MINUTES = 10;

/** The platform of this process, as `binaries` names it. */
export const currentPlatform = (): string =>
	`${process.platform}-${process.arch}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a path stays below the folder it is taken from. */
const isInside = (path: string): boolean =>
	!path.startsWith("/") &&
	path.split("/").every((part) => part !== "" && part !== "..");

function sourceOf(value: unknown): BinarySource | undefined {
	if (!isRecord(value)) return undefined;
	const { url, sha256, file } = value;
	return typeof url === "string" &&
		/^https:\/\/\S+$/.test(url) &&
		typeof sha256 === "string" &&
		SHA256.test(sha256) &&
		typeof file === "string" &&
		isInside(file)
		? { url, sha256, file }
		: undefined;
}

/** Reads the `binaries` field of a plugin's package.json; throws when it is invalid. `where` starts the message. */
export function parseBinaries(value: unknown, where: string): PluginBinaries {
	const field = `${where}: tingbokPlugin.binaries`;
	if (!isRecord(value)) throw new Error(`${field} must be an object`);
	const binaries: Record<string, Record<string, BinarySource>> = {};
	for (const [name, platforms] of Object.entries(value)) {
		if (!NAME.test(name)) {
			throw new Error(
				`${field}: "${name}" may have lower-case letters, digits and hyphens only`,
			);
		}
		if (!isRecord(platforms) || Object.keys(platforms).length === 0) {
			throw new Error(`${field}.${name} must name at least one platform`);
		}
		binaries[name] = {};
		for (const [platform, given] of Object.entries(platforms)) {
			const source = sourceOf(given);
			if (!PLATFORM.test(platform) || source === undefined) {
				throw new Error(
					`${field}.${name}.${platform} needs a platform such as linux-x64, an https: url, the sha256 of the archive, and the file in it`,
				);
			}
			binaries[name][platform] = source;
		}
	}
	return binaries;
}

/** Downloads an address as bytes. Tests give one of their own. */
export type Download = (url: string) => Promise<Uint8Array>;

const download: Download = async (url) => {
	const response = await fetch(url, {
		signal: AbortSignal.timeout(DOWNLOAD_MINUTES * 60_000),
	});
	if (!response.ok) throw new Error(`the server answered ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
};

export type FetchBinariesOptions = {
	/** The folder that keeps what was fetched, so that it is fetched once. */
	cacheDir: string;
	platform?: string;
	download?: Download;
};

/** Unpacks one file of an archive, which must have the digest, into a folder of the cache named by the digest. */
async function fetchBinary(
	{ url, sha256, file }: BinarySource,
	{ cacheDir, download: load = download }: FetchBinariesOptions,
): Promise<string> {
	const folder = join(cacheDir, sha256);
	const program = join(folder, basename(file));
	if (existsSync(program)) return program;
	const archive = await load(url);
	const digest = createHash("sha256").update(archive).digest("hex");
	if (digest !== sha256) {
		throw new Error(`its SHA-256 digest is ${digest}, not ${sha256}`);
	}
	mkdirSync(cacheDir, { recursive: true });
	const scratch = mkdtempSync(join(cacheDir, "fetch-"));
	try {
		writeFileSync(join(scratch, "archive.tar.gz"), archive);
		execFileSync(
			"tar",
			["-xzf", "archive.tar.gz", "--no-same-owner", "--", file],
			{ cwd: scratch, stdio: "pipe" },
		);
		chmodSync(join(scratch, file), 0o755);
		mkdirSync(folder, { recursive: true });
		// In one step, so that another process never finds half a file.
		renameSync(join(scratch, file), program);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
	return program;
}

/**
 * Fetches the programs a plugin names for this platform and returns the path of each by its name. A program that is
 * already in the cache is not fetched again. Throws when one is not offered for the platform, cannot be fetched or
 * has another digest than the plugin says.
 */
export async function fetchBinaries(
	plugin: { id: string; binaries?: PluginBinaries | undefined },
	options: FetchBinariesOptions,
): Promise<Record<string, string>> {
	const { platform = currentPlatform() } = options;
	const paths: Record<string, string> = {};
	for (const [name, platforms] of Object.entries(plugin.binaries ?? {})) {
		const source = platforms[platform];
		if (source === undefined) {
			throw new Error(
				`${plugin.id}: the program ${name} is offered for ${Object.keys(platforms).join(", ")}, not for ${platform}`,
			);
		}
		try {
			paths[name] = await fetchBinary(source, options);
		} catch (error) {
			throw new Error(
				`${plugin.id}: the program ${name} (${source.url}) could not be fetched: ${(error as Error).message}`,
				{ cause: error },
			);
		}
	}
	return paths;
}
