# Decision Record: Hono security update

- Date: 2026-11-30
- Status: Proposed
- Owner: srmdn
- Related PR: https://github.com/srmdn/quran-tracker/pull/13

## Context

The production dependency audit reports five Hono advisories against the pinned 4.13.13 release. They concern routing and middleware coverage, form validation, CSRF middleware, and CSS rendering. Source inspection found no use of Hono `mount`, `hono/css`, `hono/csrf`, or `validator`, but the application does use wildcard middleware for authenticated and administrative routes. Individual exploitability has not been established. CI blocks the streak protection release while any runtime dependency advisory remains.

## Decision

Propose upgrading Hono to the minimum version that fixes all five reported advisories, 4.13.16, and retaining the existing runtime audit gate. Do not disable or suppress the advisories. Review the effect on application routing and middleware before deployment.

## Rationale

A pinned patched release clears the known dependency findings without broadening the update to unrelated packages. Since routing and middleware affect authorization boundaries, successful dependency installation alone is insufficient validation.

## Consequences

The release artifact must include the new Hono dependency; reusing the prior release's dependency tree would retain the affected version. The existing Bun runtime, configuration, and application data remain separate from the package update. Automated tests and an isolated route smoke test are required. Deployment requires explicit review of the security impact and approval of the revised runtime dependency.

## Risk Tier

Tier 2: the framework supplies routing and middleware used by authenticated and administrative paths. Human security review, tests of authentication and authorization boundaries, and a rollback plan are required before production.

## Follow-up Actions

- [x] Review the advisories and inspect application use of affected APIs.
- [x] Run the dependency audit, typecheck, 64 tests, and isolated public, member, admin access-control, CSRF, and reading-route checks.
- [ ] Obtain human security review before deploying the revised artifact.
