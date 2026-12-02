# Copilot Instructions

`AGENTS.md` is the project source of truth. Before each task, read `AGENTS.md`, `README.md`, `ROADMAP.md`, the active phase prompt when one exists, and directly relevant documentation. Do not duplicate or override project rules here.

After a code change, run only the smallest existing tests that directly cover the changed behavior and affected integration boundaries. Do not run unrelated tests or full suites by default; broaden testing only for cross-cutting changes, evidence of wider regressions, or an explicit user request. Documentation-only changes do not require tests unless a documentation validator applies.

Report exactly which checks ran and their actual results. Never imply that unrun tests, deployment, production validation, or coverage checks succeeded.
