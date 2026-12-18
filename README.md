# Proofline

Proofline is a hosted API for the Context War problem. Given a case ID, a question and up to 30 short records, it decides whether a student qualifies for a campus placement drive (`eligible`, `ineligible` or `insufficient_info`) and returns the fewest record IDs that prove the answer.

> Stub. Sections still to be filled in during Phase 6: live URL, deployed commit SHA, request and response examples, how the decision is made, local run steps, environment variables, pre-built disclosure.

- Spec: [docs/PRD.md](docs/PRD.md)
- AI-usage log: [PROMPTS.md](PROMPTS.md)

## Run locally

```bash
npm install
npm run dev
```

## Environment variables

See [.env.example](.env.example). Names only; values are never committed.

## Pre-built

Scaffolded with `create-next-app` (Next.js 16.5.3, TypeScript, App Router). Built during the hackathon with Claude Code.
