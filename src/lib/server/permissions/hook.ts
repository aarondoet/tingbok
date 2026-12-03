import type { PermissionCheck } from "./types.ts";

/**
 * The deny-only `permission.check` hook. It runs after a permission's rule (and on every source
 * of an implication) and can only deny. Until plugins can register hooks it denies nothing.
 */
export const permissionCheck: PermissionCheck = () => true;
