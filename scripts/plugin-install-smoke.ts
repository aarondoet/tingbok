/*
 * The `plugin:install-smoke` CI job: builds the example Dockerfile of the docs
 * against a fixture plugin repository that this script serves itself, then starts the image and sees
 * the plugin built in and, being third-party, not enabled. Builds: pinned to a release tag, without a ref (the newest tag), the same plugin
 * as an npm package with its shrinkwrap, and with an invalid plugin (its manifest version does not equal
 * its tag), which must fail with the plugin's name and the reason. The runtime image must contain
 * neither git nor the sources.
 *
 * The fixture is served by `git daemon`. Its https:// address is rewritten to git:// inside the build
 * with a git URL rewrite (`insteadOf`), so the specifiers stay as the docs write them. The npm package
 * comes from a registry of one package that this script runs, set as the build's npm registry.
 *
 * Usage: node scripts/plugin-install-smoke.ts (needs docker, git, npm and the free ports 9418 and 4873).
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const FIXTURE = join(root, "tests/fixtures/builder/plugin-repo");
const EXAMPLE = join(root, "docs/examples/plugin-build/Dockerfile");
const FIXTURE_HOST = "https://fixture.test/";
const DAEMON_PORT = 9418;
const REGISTRY_PORT = 4873;
const DB = "tingbok-plugin-smoke-db";
/** The published port of the database: the runner may run its own PostgreSQL on 5432. */
const DB_PORT = 55432;
const APP = "tingbok-plugin-smoke-app";
const BUILDER_IMAGE = "tingbok-builder:ci";
const RUNTIME_IMAGE = "tingbok:ci";

type Result = { ok: boolean; output: string };

/** Runs a command; its output is returned, a failure throws. */
function sh(command: string, args: readonly string[]): string {
	return execFileSync(command, [...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
}

/** Runs a command and reports whether it succeeded, with its output (stdout and stderr). */
function attempt(command: string, args: readonly string[]): Result {
	try {
		return { ok: true, output: sh(command, args) };
	} catch (error) {
		const failure = error as { stdout?: string; stderr?: string };
		return {
			ok: false,
			output: `${failure.stdout ?? ""}${failure.stderr ?? ""}`,
		};
	}
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A git command with a fixed identity and no signing (the fixture is a throwaway repository). */
function git(args: readonly string[], cwd: string): string {
	return execFileSync(
		"git",
		[
			"-c",
			"user.name=fixture",
			"-c",
			"user.email=fixture@example.invalid",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"tag.gpgsign=false",
			...args,
		],
		{ cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
	);
}

/** Creates the fixture repository (the plugin at its root, one commit) under `repos/budget`. */
function makeRepository(repos: string): string {
	const dir = join(repos, "budget");
	mkdirSync(dir, { recursive: true });
	cpSync(FIXTURE, dir, { recursive: true });
	git(["init", "-q", "-b", "main"], dir);
	git(["add", "-A"], dir);
	git(["commit", "-q", "-m", "fixture plugin"], dir);
	return dir;
}

/**
 * Packs the fixture as an npm package that publishes a shrinkwrap, and writes a registry that serves
 * this one package. Returns the registry's script, which runs in its own process: the Docker builds
 * block this one.
 */
function makeRegistry(scratch: string): string {
	const dir = join(scratch, "npm-package");
	cpSync(FIXTURE, dir, { recursive: true });
	renameSync(join(dir, "package-lock.json"), join(dir, "npm-shrinkwrap.json"));
	const [packed] = JSON.parse(
		execFileSync("npm", ["pack", "--json", "--pack-destination", scratch], {
			cwd: dir,
			encoding: "utf8",
		}),
	) as [{ filename: string; name: string; version: string }];
	const tarball = join(scratch, packed.filename);
	const manifest = JSON.parse(
		readFileSync(join(dir, "package.json"), "utf8"),
	) as Record<string, unknown>;
	const packument = {
		name: packed.name,
		"dist-tags": { latest: packed.version },
		versions: {
			[packed.version]: {
				...manifest,
				dist: {
					tarball: `http://127.0.0.1:${REGISTRY_PORT}/package.tgz`,
					integrity: `sha512-${createHash("sha512").update(readFileSync(tarball)).digest("base64")}`,
				},
			},
		},
	};
	const script = join(scratch, "registry.mjs");
	writeFileSync(
		script,
		`import { readFileSync } from "node:fs";
import { createServer } from "node:http";

createServer((request, response) => {
	if (request.url === "/package.tgz") response.end(readFileSync(${JSON.stringify(tarball)}));
	else if (request.url === ${JSON.stringify(`/${packed.name}`)}) {
		response.setHeader("content-type", "application/json");
		response.end(${JSON.stringify(JSON.stringify(packument))});
	} else response.writeHead(404).end();
}).listen(${REGISTRY_PORT}, "127.0.0.1");
`,
	);
	return script;
}

/** Waits until the daemon serves the fixture. */
async function waitForDaemon(): Promise<void> {
	for (let attempt = 0; attempt < 50; attempt++) {
		if (attempts(["ls-remote", `git://127.0.0.1:${DAEMON_PORT}/budget`]))
			return;
		await sleep(200);
	}
	throw new Error(
		`git daemon did not serve the fixture on port ${DAEMON_PORT}`,
	);
}

function attempts(args: readonly string[]): boolean {
	return attempt("git", args).ok;
}

/**
 * The example Dockerfile for one variant: its images are the ones this job built, the plugin list is the
 * variant's, and the fixture address is rewritten to the daemon before the build runs.
 */
function variantDockerfile(plugin: string): string {
	const example = readFileSync(EXAMPLE, "utf8")
		.replace(
			"ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}-builder",
			BUILDER_IMAGE,
		)
		.replace(
			"FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}\n",
			`FROM ${RUNTIME_IMAGE}\n`,
		);
	const build = /RUN tingbok-build[\s\S]*?(?=\n\nFROM )/;
	if (!build.test(example))
		throw new Error("the example Dockerfile has no tingbok-build line");
	return example.replace(
		build,
		`RUN git config --system url."git://127.0.0.1:${DAEMON_PORT}/".insteadOf "${FIXTURE_HOST}"\nENV npm_config_registry=http://127.0.0.1:${REGISTRY_PORT}/\nRUN tingbok-build --plugin ${plugin}`,
	);
}

/** Builds a variant's image from its Dockerfile, on the host network so the daemon is reachable. */
function buildVariant(name: string, plugin: string, scratch: string): Result {
	const context = join(scratch, `context-${name}`);
	mkdirSync(context, { recursive: true });
	const file = join(scratch, `Dockerfile.${name}`);
	writeFileSync(file, variantDockerfile(plugin));
	return attempt("docker", [
		"build",
		"--network",
		"host",
		"--progress",
		"plain",
		"-f",
		file,
		"-t",
		`tingbok-plugin-smoke:${name}`,
		context,
	]);
}

/** The app's environment: the variables of the example compose file, with throwaway secrets. */
function appEnvironment(): string[] {
	return [
		"-e",
		"PUBLIC_URL=http://localhost:3000",
		"-e",
		"DB_HOST=127.0.0.1",
		"-e",
		`DB_PORT=${DB_PORT}`,
		"-e",
		"DB_NAME=tingbok",
		"-e",
		"DB_USER=tingbok",
		"-e",
		"DB_PASSWORD=smoke-password",
		"-e",
		"OIDC_ISSUER=https://sso.example.invalid/realms/main",
		"-e",
		"OIDC_CLIENT_ID=tingbok",
		"-e",
		"OIDC_CLIENT_SECRET=smoke-secret",
		"-e",
		"OIDC_ADMIN_GROUP=admin",
		"-e",
		`SETTINGS_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`,
		"-e",
		"STORAGE_LOCAL_DIR=/tmp/storage",
		"-e",
		"MIGRATE_ON_START=1",
	];
}

/** Starts a database and the app of an image; returns once the app reports healthy. */
async function startApp(image: string): Promise<void> {
	sh("docker", [
		"run",
		"-d",
		"--name",
		DB,
		"--publish",
		`127.0.0.1:${DB_PORT}:5432`,
		"-e",
		"POSTGRES_DB=tingbok",
		"-e",
		"POSTGRES_USER=tingbok",
		"-e",
		"POSTGRES_PASSWORD=smoke-password",
		"postgres:19",
	]);
	for (
		let attempt = 0;
		attempt < 60 &&
		!attempts(["exec", DB, "pg_isready", "-U", "tingbok", "-d", "tingbok"]);
		attempt++
	) {
		await sleep(1000);
	}
	sh("docker", [
		"run",
		"-d",
		"--name",
		APP,
		"--network",
		"host",
		...appEnvironment(),
		image,
	]);
	for (let attempt = 0; attempt < 90; attempt++) {
		const health = sh("docker", [
			"inspect",
			"--format",
			"{{.State.Health.Status}}",
			APP,
		]).trim();
		if (health === "healthy") return;
		if (health === "unhealthy")
			throw new Error(`the app is unhealthy:\n${sh("docker", ["logs", APP])}`);
		await sleep(2000);
	}
	throw new Error(
		`the app did not become healthy:\n${sh("docker", ["logs", APP])}`,
	);
}

/** The plugin ids and their enablement, as the database's plugin_state table has them. */
function pluginStates(): string {
	return sh("docker", [
		"exec",
		DB,
		"psql",
		"-U",
		"tingbok",
		"-d",
		"tingbok",
		"-tAc",
		"select plugin_id || '=' || case when enabled then 'on' else 'off' end from plugin_state",
	]).trim();
}

/** Removes the containers of a run. */
function removeContainers(): void {
	for (const name of [APP, DB]) attempt("docker", ["rm", "-f", name]);
}

/**
 * Starts an image, checks that its build holds the fixture and that the first start left it disabled,
 * and stops it again.
 */
async function checkInstalled(name: string): Promise<void> {
	try {
		await startApp(`tingbok-plugin-smoke:${name}`);
		if (
			!attempt("docker", [
				"exec",
				APP,
				"grep",
				"-rq",
				"fixture:budget",
				"/app/build",
			]).ok
		) {
			throw new Error(`the ${name} image does not contain fixture:budget`);
		}
		const states = pluginStates();
		if (states.split("\n").includes("fixture:budget=on")) {
			throw new Error(
				`the ${name} image enabled fixture:budget by itself (plugin_state: ${states})`,
			);
		}
		console.log(
			`${name}: built, started, fixture:budget installed and disabled`,
		);
	} finally {
		removeContainers();
	}
}

async function main(): Promise<void> {
	const scratch = mkdtempSync(join(tmpdir(), "tingbok-plugin-smoke-"));
	const repos = join(scratch, "repos");
	let daemon: ChildProcess | undefined;
	let registry: ChildProcess | undefined;
	try {
		const repository = makeRepository(repos);
		git(["tag", "v0.1.0"], repository);
		daemon = spawn(
			"git",
			[
				"daemon",
				"--reuseaddr",
				`--base-path=${repos}`,
				"--export-all",
				"--enable=upload-pack",
				"--listen=127.0.0.1",
				`--port=${DAEMON_PORT}`,
				repos,
			],
			{ stdio: "ignore" },
		);
		await waitForDaemon();
		registry = spawn(process.execPath, [makeRegistry(scratch)], {
			stdio: "inherit",
		});

		// 1. Pinned to a release tag.
		const tagged = buildVariant(
			"tagged",
			"https://fixture.test/budget@v0.1.0",
			scratch,
		);
		if (!tagged.ok)
			throw new Error(`the tagged build failed:\n${tagged.output}`);
		await checkInstalled("tagged");

		// 2. Without a ref: the newest release tag (v0.1.0 is the only one so far).
		const untagged = buildVariant(
			"untagged",
			"https://fixture.test/budget",
			scratch,
		);
		if (!untagged.ok)
			throw new Error(`the build without a ref failed:\n${untagged.output}`);
		await checkInstalled("untagged");

		// 3. The same plugin as an npm package, locked by the shrinkwrap it publishes.
		const packaged = buildVariant("npm", "npm:fixture-budget@0.1.0", scratch);
		if (!packaged.ok)
			throw new Error(
				`the build of an npm package failed:\n${packaged.output}`,
			);
		await checkInstalled("npm");

		// 4. The runtime image has neither git nor the sources.
		const files = sh("docker", [
			"run",
			"--rm",
			"--entrypoint",
			"sh",
			"tingbok-plugin-smoke:untagged",
			"-c",
			"command -v git || echo no-git; ls -1 /app",
		]);
		if (!files.split("\n").includes("no-git"))
			throw new Error(`the runtime image contains git:\n${files}`);
		for (const forbidden of [
			"src",
			"scripts",
			"packages",
			".git",
			"plugins.local.ts",
		]) {
			if (files.split("\n").includes(forbidden))
				throw new Error(`the runtime image contains /app/${forbidden}`);
		}
		console.log("runtime image: no git, no sources");

		// 5. An invalid plugin fails the build with its name and the reason.
		git(["tag", "v0.2.0"], repository);
		const invalid = buildVariant(
			"invalid",
			"https://fixture.test/budget@v0.2.0",
			scratch,
		);
		if (invalid.ok) throw new Error("the build of an invalid plugin succeeded");
		if (
			!invalid.output.includes("fixture:budget") ||
			!invalid.output.includes("does not equal the tag v0.2.0")
		) {
			throw new Error(
				`the failure does not name the plugin and its reason:\n${invalid.output}`,
			);
		}
		console.log(
			"invalid plugin: the build fails with the plugin's name and reason",
		);
	} finally {
		removeContainers();
		daemon?.kill();
		registry?.kill();
		rmSync(scratch, { recursive: true, force: true });
	}
}

main().catch((error: unknown) => {
	console.error(`plugin:install-smoke: ${(error as Error).message}`);
	process.exitCode = 1;
});
