/*
 * Every seed of `npm run seed`, in the order they run. Append-only: add new seeds at the end.
 * Demo data arrives with the features it shows (meeting types, protocols, todos, motions).
 */
import { demoSeed } from "./demo.ts";
import type { Seed } from "./seed.ts";

export const seeds: readonly Seed[] = [demoSeed];
