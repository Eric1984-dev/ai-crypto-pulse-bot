# ChatGPT Project Memory

This file stores context and collaboration preferences for ChatGPT when helping in this repository. It is not project implementation documentation or an instruction source for GitHub Copilot. `AGENTS.md` remains the project's source of truth for development requirements.

## How to help

- The user wants ChatGPT to help write ready-to-paste GitHub Copilot prompts tailored to CryptoPulse.
- For analysis prompts, default to read-only investigation unless the user asks for edits.
- Ask Copilot to inspect relevant code, tests, and documentation; cite concrete file paths and line numbers; separate verified facts from assumptions; and report unrun or blocked checks honestly.
- Prompts should respect the current phase, paper-trading-only mode, risk controls, security and database rules, and the 12 Vercel Function limit in `AGENTS.md`.
- Before relying on this snapshot, inspect the current roadmap, working tree, source, and newest relevant Markdown reports. A plan or audit is not an implementation; local checks do not prove production deployment or behavior.

## Current project status

Do not maintain a dated status snapshot here. Before giving project-specific guidance, inspect `AGENTS.md`, `README.md`, `ROADMAP.md`, the current source, and the newest relevant reports. The roadmap and current operational documentation are authoritative for status; historical reports are evidence, not proof of current deployment.
