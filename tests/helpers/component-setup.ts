import { afterEach } from "vitest";
// The app's styles (Tailwind and the SDK's tokens), so axe checks the real colours.
import "../../src/app.css";
import { setPointer } from "./pointer.ts";

// Every component test starts with a mouse; tests that need touch switch with setPointer("coarse").
afterEach(() => setPointer("fine"));
