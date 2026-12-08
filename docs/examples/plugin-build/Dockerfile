# An operator's image with third-party plugins, compiled in (SPEC §8.11). Build it from the folder
# that holds this file: docker compose build (see docker-compose.yml next to it).
#
# Plugins are pinned to a release tag (recommended) or a full commit SHA. An omitted ref means the
# newest release tag of the repository. Installing a plugin means trusting its code: it runs inside
# the app's process with the app's privileges. Trust is the operator's decision (see the README).
ARG TINGBOK_VERSION=1.4.0
FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}-builder AS builder
# For a private GitHub repository, add  --mount=type=secret,id=github_token  to the RUN line below
# and pass the token as a secret named github_token (it never enters a layer or the build log).
RUN tingbok-build \
        --plugin github.com/acme/tingbok-budget@v1.2.0 \
        --plugin github.com/acme/tingbok-printer/ipp@v0.3.1 \
        --plugin github.com/acme/tingbok-minutes-export

FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}
COPY --from=builder /app/build /app/build
