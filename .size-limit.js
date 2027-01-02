import { readChecks } from "./scripts/bundle-budget.ts";

// `npm run size` builds the app as it is shipped and checks it: see `scripts/bundle-budget.ts`.
export default await readChecks(".svelte-kit/output");
