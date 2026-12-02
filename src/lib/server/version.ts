import { APP_VERSION } from "$app/env/private";

/** The running app's version: `APP_VERSION` when set, otherwise the package.json version at build time. */
export const appVersion: string = APP_VERSION ?? __APP_VERSION__;
