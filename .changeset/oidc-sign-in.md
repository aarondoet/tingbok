---
"tingbok": minor
---

Added sign-in through your OpenID Connect provider. The "Sign in" link in the header leads to a sign-in page that sends you to the provider and back to the page you came from; the header then shows who is signed in and offers "Sign out". Both work without JavaScript. There are no passwords in Tingbok. Your interface language is saved with your account at the first sign-in. Repeated sign-in attempts from one address are limited, across all instances. Signing out ends the Tingbok session only, not the one at your provider.

Upgrade: set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (an instance does not start without them), and register Tingbok at your provider as a confidential client with the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`. `OIDC_SCOPES` is optional (default `openid profile email offline_access`). Behind a reverse proxy, set `ADDRESS_HEADER` (for example `X-Forwarded-For`) and `XFF_DEPTH` so that the sign-in limit counts each client, not the proxy. The compose files now require `OIDC_ISSUER` and `OIDC_CLIENT_ID` in the environment and read the client secret from the `oidc_client_secret` secret.
