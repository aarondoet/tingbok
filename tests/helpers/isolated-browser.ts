/*
 * The browsers of local test runs, in a container with a network of its own.
 *
 * When a container or a Docker network starts or stops, the network interfaces of the host change, and
 * Chromium then fails every request that still waits for a connection (ERR_NETWORK_CHANGED), also requests to
 * localhost. The tests start containers themselves, and so does everything else on a developer's machine. The
 * interfaces inside a container do not change, so the browsers run there: in CI's Playwright image, started as
 * a Playwright server. The app and the test runner stay on the host, and the browsers reach every localhost
 * port through the test runner's connection (`exposeNetwork`).
 *
 * CI uses the browsers of its own image or runner. `TINGBOK_LOCAL_BROWSER=1` uses the browsers installed on
 * this machine, for example to watch a test with `--headed` or `--ui`. The visual project always uses the
 * image, because its baselines depend on the image's fonts.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const PORT = 3901;
const WORKFLOW = new URL("../../.github/workflows/ci.yml", import.meta.url);
const NODE_MODULES = new URL("../../node_modules", import.meta.url);

type Env = Record<string, string | undefined>;

/** Whether this run uses the browsers in the container. */
export function usesIsolatedBrowser(env: Env): boolean {
	if (env.CI) return false;
	return env.TINGBOK_VISUAL === "1" || env.TINGBOK_LOCAL_BROWSER !== "1";
}

/**
 * How Playwright connects to the browsers in the container, or undefined for a local browser. The address is
 * read when a browser is opened: the global setup below sets it, after the configuration was loaded.
 */
export function browserConnection(
	env: Env,
): { readonly wsEndpoint: string; exposeNetwork: string } | undefined {
	if (!usesIsolatedBrowser(env)) return undefined;
	return {
		get wsEndpoint() {
			return env.TINGBOK_BROWSER_WS ?? "";
		},
		exposeNetwork: "<loopback>",
	};
}

/** The Playwright image CI's e2e job runs in (`.github/workflows/ci.yml`). */
export function ciImage(workflow: string): string {
	const image = /image: (mcr\.microsoft\.com\/playwright:\S+)/.exec(
		workflow,
	)?.[1];
	if (!image) throw new Error("No Playwright image in the CI workflow.");
	return image;
}

/**
 * The `docker run` arguments that start the browser server of `image`. Its port is published on this machine
 * only. The container ends when its standard input closes, so it never outlives the test run, not even one that
 * was killed.
 */
export function dockerArgs(
	image: string,
	name: string,
	nodeModules: string,
	user: string,
): string[] {
	return [
		"run",
		"--rm",
		"--init",
		"--interactive",
		"--ipc=host",
		`--publish=127.0.0.1::${PORT}`,
		`--name=${name}`,
		`--user=${user}`,
		// Firefox needs a home directory that its user owns.
		"--env=HOME=/tmp",
		`--volume=${nodeModules}:/tests/node_modules:ro`,
		"--workdir=/tests",
		image,
		"sh",
		"-c",
		`node node_modules/playwright/cli.js run-server --port=${PORT} --host=0.0.0.0 & exec cat`,
	];
}

/** Waits until the browser server prints its address; fails when the container ends before that. */
async function untilListening(container: ChildProcess): Promise<void> {
	const ended = new AbortController();
	const listening = (async () => {
		for await (const line of createInterface({ input: container.stdout! })) {
			if (line.startsWith("Listening on")) return;
		}
		throw new Error("the container ended");
	})();
	const failed = once(container, "error", { signal: ended.signal }).then(
		([error]) => {
			throw error;
		},
	);
	failed.catch(() => {});
	try {
		await Promise.race([listening, failed]);
	} catch (cause) {
		throw new Error(
			"The container with the test browsers did not start. It needs Docker; TINGBOK_LOCAL_BROWSER=1 uses the browsers installed on this machine instead.",
			{ cause },
		);
	} finally {
		ended.abort();
	}
}

/**
 * Global setup of Vitest's component project and of Playwright: starts the browsers and names their address in
 * `TINGBOK_BROWSER_WS`. Does nothing for a local browser, or when the variable already names a server.
 */
export default async function setup(): Promise<() => Promise<void>> {
	if (!usesIsolatedBrowser(process.env) || process.env.TINGBOK_BROWSER_WS)
		return async () => {};
	const name = `tingbok-browser-${process.pid}`;
	const { uid, gid } = userInfo();
	const container = spawn(
		"docker",
		dockerArgs(
			ciImage(readFileSync(WORKFLOW, "utf8")),
			name,
			fileURLToPath(NODE_MODULES),
			`${uid}:${gid}`,
		),
		// A process group of its own: Ctrl+C must reach the test runner, which then stops the container. The
		// error output shows the download of the image on the first run.
		{ stdio: ["pipe", "pipe", "inherit"], detached: true },
	);
	await untilListening(container);
	// Nothing reads the output from here on, and it must not fill up.
	container.stdout.resume();
	const address = execFileSync("docker", ["port", name, String(PORT)], {
		encoding: "utf8",
	}).trim();
	process.env.TINGBOK_BROWSER_WS = `ws://${address}/`;
	return async () => {
		delete process.env.TINGBOK_BROWSER_WS;
		const exited = once(container, "exit");
		container.stdin.end();
		await exited;
	};
}
