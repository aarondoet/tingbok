import { afterEach } from "vitest";
import { setPointer } from "./pointer.ts";

// Every component test starts with a mouse; tests that need touch switch with setPointer("coarse").
afterEach(() => setPointer("fine"));
