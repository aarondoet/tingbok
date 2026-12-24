import { afterEach } from "vitest";
import { cleanup } from "vitest-browser-svelte";
// The app's styles (Tailwind and the SDK's tokens), so axe checks the real colours.
import "../../src/app.css";
import { setPointer } from "./pointer.ts";

// Unmount before the test file's own afterEach, which often takes the locale away: a component that is still
// mounted and gets a late answer would then render a message without one, as an unhandled error.
afterEach(() => cleanup());

// Every component test starts with a mouse; tests that need touch switch with setPointer("coarse").
afterEach(() => setPointer("fine"));
