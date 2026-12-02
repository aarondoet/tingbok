# ADR 0017: Releases with Changesets, GitHub Actions, GHCR and GitHub Releases

- Status: accepted
- Date: 2026-12-02

## Context

Releases need a user-facing changelog, semantic versions, versioned container images and published release notes, produced reliably and repeatably, and easy for the owner to trigger.

## Decision

- Changesets record user-facing changes per pull request and produce `CHANGELOG.md` and the version bump.
- GitHub Actions runs CI and the release workflows.
- Images are published to the GitHub Container Registry with semantic version tags (`X.Y.Z`, `X.Y`, `X`, `latest`), plus `edge` for the default branch and `sha-<short>` for every build; `X.Y.Z` is immutable.
- Every version gets a GitHub Release whose notes are its changelog section, with the SBOM and the packed plugin SDK attached.
- A release is triggered by merging the "Release vX.Y.Z" pull request, or by the one-click `release:cut` workflow.

## Consequences

- The changelog lives in the repository and on the Releases page, not in the app.
- Release workflows authenticate with a fine-grained personal access token (`RELEASE_TOKEN`), because pushes made with the built-in token start no further workflows.
- Only the project owner cuts releases.
