# Project guidance

Quran Tracker uses Bun, Hono with JSX server rendering, and SQLite. Keep changes
focused and preserve existing user data and unrelated work.

- Use Bun and the project's existing scripts. Run `bun test` and
  `bunx tsc --noEmit` for code changes.
- After changing Tailwind classes, markup, or `src/input.css`, run
  `bun run build:css` and include the generated `public/tailwind.css` if changed.
- Do not commit credentials, private user data, databases, environment files,
  or deployment-specific infrastructure details.
- Security-sensitive changes require a documented decision and human review.
- Follow the contribution and security reporting guidance in `CONTRIBUTING.md`
  and `SECURITY.md`.
- In the owner-maintained checkout, read `.local/maintenance/README.md` and
  `.local/maintenance/project-instructions.md` when present. These private
  files are not included in a fresh clone.
