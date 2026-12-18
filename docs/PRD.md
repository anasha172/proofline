# Proofline PRD: Context War agent

Dec 18, 2026 · @AKK

## Overview

Proofline is a hosted API that decides whether a student qualifies for a campus placement drive and returns the fewest records that prove the answer. It is our entry for the Context War problem in the Klymb vibe-coding hackathon: given a case ID, a question and 30 short records, it returns `eligible`, `ineligible` or `insufficient_info` plus one to five document IDs.

**Goals**

- Score 100 on the demo case: `eligible` with D1, D3 and D5.
- Return a valid response on every request: a known decision and one to five distinct IDs that exist in the packet.
- Stay correct on outdated policies, misleading messages and cases where one changed fact reverses the answer.
- Ship the three judged artifacts: a public GitHub repo, a live URL and a PROMPTS.md.

**Non-goals**

- No accounts, database or user management.
- No UI beyond one tester page where a judge can paste a case and see the result.
- No second hackathon track until Context War is deployed and stable.

## Hackathon requirements and scoring

The judges run the live product on qualifying cases (up to 50 points) and fresh live cases (up to 20 points), then award three judge scores of up to 10 points each. Every item below must be met, because a missing artifact or an invalid response can zero out points.

| Requirement | Source | How Proofline meets it |
| --- | --- | --- |
| Public, cloneable GitHub repo with full source | Judges’ checklist | Repo is public from the first commit; no private submodules |
| Name the deployed commit | Judges’ checklist | Commit SHA written in README and `docs/SUBMISSION.md`, plus a git tag |
| Document inputs and outputs | Judges’ checklist | README section with request and response examples |
| Disclose anything pre-built | Judges’ checklist | README section listing scaffolds, libraries and templates used |
| Live URL anyone can open | Judges’ checklist | Vercel production URL with a working tester page and `POST /api/context-war` |
| AI-usage log | Judges’ checklist | `PROMPTS.md` kept from the first prompt, showing testing and revisions |
| Accept case ID, question and documents at `POST /api/context-war` | Problem 1 brief | Route handler with tolerant input parsing |
| `decision` is one of three values; `evidence` is 1 to 5 distinct, known IDs | Problem 1 brief | Final validator that repairs or falls back before every response |

**Per-case score (100 points).** A correct decision earns 40. Evidence earns up to 60, using 120 × matching IDs ÷ (submitted ID count + expected ID count), against the best accepted minimal set. Extra IDs cost points: the correct three records score 100, two of three score 88, and the correct three plus two unrelated records score 85. Invalid responses score zero.

**Overall.** Example from the judges: 90% on qualifying cases, 80% on live cases and 26 judge points gives 45 + 16 + 26 = 87. Winners are announced Sunday, 27 December 2026.

The brief we have does not name the three judge criteria. We assume they cover code quality, documentation and the evidence of genuine vibe-coding in PROMPTS.md, and build to all three.

## API contract

One endpoint, `POST /api/context-war`, always answers with HTTP 200 and a valid body. The brief does not publish exact field names, so the parser accepts common spellings and the README documents the one canonical shape.

**Request**

```json
{
  "case_id": "C-001",
  "question": "Does Asha qualify for the Nexa drive?",
  "documents": [
    { "id": "D1", "text": "Nexa requires a CGPA of at least 7.0 and zero active backlogs." },
    { "id": "D2", "text": "Draft policy: Nexa requires a CGPA of at least 7.5." },
    { "id": "D3", "text": "Official record: Asha, CGPA 7.2." },
    { "id": "D5", "text": "Official record: Asha has no active backlogs." }
  ]
}
```

**Response**

```json
{
  "decision": "eligible",
  "evidence": ["D1", "D3", "D5"]
}
```

| Field | Rule |
| --- | --- |
| `decision` | Exactly `eligible`, `ineligible` or `insufficient_info` |
| `evidence` | One to five distinct IDs, each present in the request’s `documents` |
| Extra fields | Omitted by default; `?debug=1` adds `rationale` and `trace` for the tester page |

**Input tolerance.** The case ID may arrive as `case_id`, `caseId` or `id`. A document may use `id` or `doc_id` for its identifier and `text`, `content` or `body` for its words; any other string fields (title, date, source, type) are kept as hints for the authority rules.

**Failure behaviour.** Malformed JSON, a missing field, a model timeout or an internal error never returns a 4xx or 5xx body. The validator returns `insufficient_info` with the most relevant policy record, or the first document ID when none is found, so the response stays valid.

## Decision logic

A language model reads the records and extracts structured facts; plain code applies the rules and makes the decision. The model never decides eligibility, so a persuasive message cannot talk the agent out of a policy.

1. **Normalize.** Parse the request, assign each record its ID, and keep any date, source or type hints.
2. **Extract.** For each record, pull out its kind (policy, student fact, correction, message), the drive it concerns, its status (draft or final), its authority (official or unofficial), and the claims it makes, such as a minimum CGPA or an active-backlog count.
3. **Resolve supersession.** A final policy replaces its draft. An official correction replaces the record it corrects. Chains of corrections resolve to the latest. Unofficial messages never override official records.
4. **Check requirements.** Compare the effective student facts with the effective policy for the drive named in the question.
5. **Decide.** Apply the rules below.
6. **Select evidence.** Choose the smallest set of records that proves the decision.
7. **Validate.** Confirm the decision value and that the evidence IDs are one to five, distinct and present in the packet.

**Authority order**

| Situation | Winner |
| --- | --- |
| Final policy vs its draft | Final policy |
| Official correction vs the earlier record | Correction |
| Official record vs a message, email or hearsay | Official record |
| Two official records of equal authority that disagree | Neither: `insufficient_info` |
| Policy for a different drive than the one asked about | Ignored |

**Decision rules**

| Outcome | When | Evidence to cite |
| --- | --- | --- |
| `ineligible` | Any single requirement is proven failed, even if other facts are missing | The policy record stating that rule, plus the record proving the failure |
| `eligible` | Every requirement is proven met by effective records | The policy record, plus one record per requirement |
| `insufficient_info` | A needed fact is missing, or equal-authority records conflict, and no disqualifier is proven | The policy record, plus the conflicting or closest-related records |

If the policy itself is the only thing proving a rule and one record states several rules, cite that record once. The set stays as small as the proof allows, because every extra ID lowers the evidence score.

**Check against the demo.** D1 (final policy), D3 (CGPA 7.2) and D5 (no active backlogs) prove `eligible`. The draft D2 is ignored. Citing only D1 and D3 scores 40 + 120 × 2 ÷ 5 = 88; adding two unrelated records scores 40 + 120 × 3 ÷ 8 = 85; the exact three scores 100.

The expected evidence sets for `ineligible` and `insufficient_info` cases are not specified in the brief. We assume the policy record plus the deciding record, and check this against any sample cases the judges publish.

## Architecture

A request passes through nine steps, and the model call is the only one that can fail.

*Diagram: The model extracts facts; code makes the decision (request pipeline · 9 steps, 1 fallback)*

The model only turns text into structured facts. If it times out or errors, a rule-based extractor takes over; every path ends in the validator, so the response is always valid.

| Layer | Choice | Reason |
| --- | --- | --- |
| Language and framework | TypeScript, Next.js App Router | One project holds the API route and the tester page |
| Hosting | Vercel, production branch `main` | Public URL with no extra setup |
| Extraction | One model call per case with all 30 records, temperature 0, structured JSON output | Handles unfamiliar phrasing in fresh live cases |
| Fallback | Regex and keyword extractor in the same module | Keeps the endpoint answering when the model is unavailable |
| Decision | Pure functions in `src/engine/` | Deterministic, unit-testable, immune to persuasive text |
| Tests | Vitest with JSON fixtures | Fast; runs in CI and locally |

## GitHub repo structure

The repo is public, named `proofline`, and a judge can clone it, read the README and find the engine, tests and AI log in under a minute. Next.js on TypeScript keeps the API and the tester page in one project that deploys to Vercel without extra configuration.

```text
proofline/
├── README.md                  # what it is, live URL, deployed commit, I/O, disclosure
├── PROMPTS.md                 # AI-usage log, kept from the first prompt
├── LICENSE
├── .gitignore                 # includes .env*, node_modules, .next
├── .env.example               # variable names only, never values
├── package.json
├── tsconfig.json
├── docs/
│   ├── PRD.md                 # this document, exported
│   ├── DECISION_LOGIC.md      # rules, authority order, evidence selection
│   └── SUBMISSION.md          # live URL, commit SHA, tag, pre-built disclosure
├── src/
│   ├── app/
│   │   ├── page.tsx           # tester page: paste a case, see the result
│   │   └── api/context-war/route.ts
│   ├── engine/
│   │   ├── parse.ts           # tolerant input parsing
│   │   ├── extract.ts         # model extraction with rule-based fallback
│   │   ├── resolve.ts         # supersession and authority
│   │   ├── decide.ts          # eligible / ineligible / insufficient_info
│   │   ├── evidence.ts        # smallest proving set
│   │   └── validate.ts        # final guard on the response
│   └── types.ts
├── tests/
│   ├── fixtures/              # demo, paired and adversarial cases as JSON
│   ├── engine.test.ts
│   └── api.test.ts
└── scripts/
    ├── score.ts               # local scorer using the judges' formula
    └── smoke.sh               # curl check against the live URL
```

| File | Why judges need it | Must contain |
| --- | --- | --- |
| `README.md` | First thing read; proves the repo is documented | One-paragraph summary, live URL, deployed commit SHA, request and response examples, how the decision is made, local run steps, environment variables, pre-built disclosure, link to PROMPTS.md |
| `PROMPTS.md` | Evidence the build was genuinely vibe-coded | Dated entries of prompts, what the agent produced, how it was tested, what was revised (see AI-usage log) |
| `docs/SUBMISSION.md` | Lets judges verify what was deployed | Live URL, full commit SHA, git tag, deploy date and time, what was pre-built |
| `.env.example` | Shows configuration without leaking it | Variable names such as `ANTHROPIC_API_KEY`, empty values |
| `.gitignore` | Keeps secrets out of a public repo | `.env*` (except `.env.example`), `node_modules`, `.next` |
| `tests/` and `scripts/score.ts` | Shows the solution was tested and scored | Fixtures, paired cases, the scoring formula implemented |

**Pre-built disclosure (for the README).** List what was not written during the hackathon: the `create-next-app` scaffold, npm packages (Next.js, the model SDK, the test runner), and any starter config. State that all engine, test and documentation code was written during the event with Claude Code.

## Git identity and pushing to GitHub

Every commit is authored by you, under your name and your GitHub account, and you push from your own machine with your own credentials. Claude Code runs in your local terminal and commits through your git configuration, so nothing in the repo or its history should name Claude as author or co-author.

**1. Set your identity** once, before the first commit. Use your real name and the private no-reply address from GitHub (Settings, Emails), so commits link to your profile without exposing your email.

```bash
git config --global user.name "Your Full Name"
git config --global user.email "ID+username@users.noreply.github.com"
```

**2. Sign in as yourself.** Run `gh auth login` and choose your own account, or use your own SSH key. Claude Code never gets a separate GitHub account or token.

**3. Turn off Claude attribution** in `~/.claude/settings.json`, so no co-author trailer or “Generated with” footer is added to commits or pull requests. Claude Code versions differ in which key they read, so set both.

```json
{
  "attribution": { "commit": "", "pr": "" },
  "includeCoAuthoredBy": false
}
```

**4. Create the public repo without pushing yet.**

```bash
git init -b main
git add . && git commit -m "Initial scaffold"
gh repo create proofline --public --source=. --remote=origin
```

**5. Verify authorship, then push.** Do not trust the setting; read the log.

```bash
git log --format='%an <%ae>%n%b---'
git push -u origin main
```

Every entry should show your name and your no-reply address, and no body line should mention Claude or `Co-Authored-By`. Run the same check again after the final push.

**If a commit has the wrong author.** For the latest commit, run `git commit --amend --reset-author --no-edit`. For several, rewrite them with `git rebase -r --root --exec 'git commit --amend --reset-author --no-edit'`. Do this before pushing: rewriting pushed history needs a force-push, and it must be finished well before the code freeze.

**Commit habits.** Make small commits, one or two per working block, about 10 to 15 in total. Claude Code can draft a message, but you read it and commit it, so the history is yours.

Git authorship and disclosure are separate. The README and PROMPTS.md still state that the build used Claude Code, as the hackathon requires.

## Deployment

Proofline deploys to Vercel from the public GitHub repo and must be reachable by anyone, with no login, as soon as the first working version exists. Deploy early, then redeploy as the engine improves.

1. **Connect.** Import the GitHub repo into Vercel and deploy the `main` branch as production.
2. **Secrets.** Add `ANTHROPIC_API_KEY` in the Vercel project settings, never in the repo. Set a spending limit on that key before the URL is shared.
3. **Open access.** Turn off Vercel deployment protection for production so judges are not sent to a login page. Test the production URL, not a preview URL.
4. **Timeouts.** Set `maxDuration` on the route and design each request to finish well inside it: one model call per case, a hard timeout on it, then the rule-based fallback.
5. **Smoke test.** Run `scripts/smoke.sh` against the live URL from a different network or device: the demo case must return `eligible` with D1, D3 and D5.
6. **Name the commit.** Copy the deployed commit SHA from Vercel into the README and `docs/SUBMISSION.md`, and push a git tag such as `submission-v1`.
7. **Freeze.** After the final smoke test, stop pushing to `main`. A later push redeploys, so the named commit must stay the live one.

| Setting | Value |
| --- | --- |
| Framework | Next.js (App Router), TypeScript |
| Branch deployed | `main` |
| Environment variables | `ANTHROPIC_API_KEY` (secret), `MODEL_NAME`, `LLM_TIMEOUT_MS` |
| Endpoint | `POST /api/context-war` |
| Public page | `/` tester with the demo case preloaded |

The tester page is a convenience for judges: it pre-fills the demo case, posts it to the same endpoint and shows the decision, the evidence IDs and the rationale. It adds no second code path.

## Testing plan

We test the way the judges will: paired cases where one fact changes, and the score formula applied locally. Every test result and every fix goes into PROMPTS.md.

**Layers**

- **Unit tests** for supersession, decision rules and evidence selection, with no model calls.
- **Golden cases** in `tests/fixtures/`: the demo case plus paired variants.
- **Adversarial cases:** outdated policies, misleading messages, correction chains, other-drive policies.
- **API contract tests:** malformed input, missing fields and a simulated model timeout must still return a valid response.
- **Local scorer** (`scripts/score.ts`): implements 40 points for the decision and 120 × matching ÷ (submitted + expected) for evidence, so each run prints a score out of 100.
- **Live smoke test** against the deployed URL before and after every redeploy.

**Paired cases.** Each pair changes one verified fact. The IDs follow the demo case.

| Case | Change from the demo | Expected decision | Expected evidence |
| --- | --- | --- | --- |
| Demo | None: policy D1, draft D2 at 7.5, CGPA 7.2 (D3), no backlogs (D5) | `eligible` | D1, D3, D5 |
| CGPA drops | Official CGPA record reads 6.8 | `ineligible` | D1, D3 |
| Backlog appears | Official record shows one active backlog | `ineligible` | D1 and the backlog record |
| Draft becomes final | Policy at 7.5 is final and replaces the 7.0 policy | `ineligible` | The final policy and D3 |
| Correction raises CGPA | Official correction replaces 7.2 with 7.6 under a 7.5 final policy | `eligible` | Final policy, correction, D5 |
| Misleading message | A student email claims zero backlogs; the official record shows two | `ineligible` | D1 and the official backlog record |
| Missing evidence | No backlog record in the packet and nothing else disqualifies | `insufficient_info` | D1, D3 |
| Equal-authority conflict | Two official CGPA records disagree and neither is a correction | `insufficient_info` | D1 and both CGPA records |
| Other drive | A policy for a different company asks for 8.0 | `eligible` | D1, D3, D5 |

These rows are our own tests, not the judges’ cases. Where the expected evidence for `ineligible` and `insufficient_info` rests on our assumption, the fixture says so, so we can change it in one place if the judges publish samples.

**Exit criteria.** Local score is 100 on every golden case; no test returns an invalid response; the live smoke test passes from a second network.

## AI-usage log (PROMPTS.md)

PROMPTS.md is how the judges see that the build was genuinely vibe-coded, so it shows the real sequence: what we asked, what Claude Code produced, how we tested it and what we changed. Start it with the first prompt and append after every working session; rebuilding it at the end reads as staged.

**Rules**

- One entry per working session, newest at the bottom, with the date and time.
- Keep failures and corrections. A prompt that produced a wrong result, followed by the test that caught it and the fix, is the strongest evidence.
- Quote the important prompts in full; summarize routine ones.
- Redact API keys, tokens and personal details before committing.
- If a full chat export is easier, add it as `docs/chat-export.md` (redacted) and link it from PROMPTS.md.

**Template**

```markdown
# PROMPTS.md: how Proofline was built

Tool: Claude Code (model: <name>). Human role: product decisions, review, testing.

## 1. <date, time> — <session goal>

**Prompt**
> <the prompt, verbatim>

**What Claude produced**
<files created or changed, in one or two lines>

**How I tested it**
<command run, fixture used, score before the change>

**What was wrong and what I changed**
<failure observed, the follow-up prompt, score after the change>

## 2. <date, time> — <session goal>
...
```

**Planned entries.** Scaffold and endpoint stub; supersession rules; evidence selection; the local scorer; each failed paired case and its fix; fallback when the model times out; deployment and the smoke test; documentation pass.

## Submission checklist

Work through this list before the final push. Each item maps to something the judges will open or run.

**Repository**

- [ ] Repo is public and `git clone` works from a clean machine
- [ ] No secrets in the repo or its history; `.env.example` has names only
- [ ] README has the live URL, deployed commit SHA, request and response examples and the pre-built disclosure
- [ ] PROMPTS.md has dated entries that include failures and fixes, with secrets redacted
- [ ] `docs/SUBMISSION.md` names the URL, full commit SHA, tag and deploy time
- [ ] Tests pass with one command, and the README says which

**Git identity**

- [ ] `git config user.name` and `user.email` show your name and your GitHub no-reply address
- [ ] Claude attribution is off in `~/.claude/settings.json`
- [ ] `git log` shows you as author on every commit, with no `Co-Authored-By` trailer or “Generated with” footer
- [ ] All pushes came from your own GitHub account, and the check is repeated after the final push

**Live product**

- [ ] Production URL opens without a login and shows the tester page
- [ ] `POST /api/context-war` returns `eligible` with D1, D3 and D5 for the demo case
- [ ] Malformed input still returns a valid response
- [ ] Smoke test passes from a different network
- [ ] Model key has a spending limit

**Correctness**

- [ ] Local score is 100 on all golden cases
- [ ] Every response has a known decision and one to five distinct IDs that exist in the packet
- [ ] Draft-vs-final, correction and misleading-message cases pass

**Submission**

- [ ] Deployed commit equals the commit named in the README
- [ ] Submission form filled with the repo URL, live URL and PROMPTS.md location
- [ ] No pushes to `main` after the final smoke test

## Timeline and working hours

The plan finishes by hour 40, Sunday 10:09 AM, with a release candidate live by Saturday midnight. Kickoff is assumed to be Friday 6:09 PM, because 2.5 hours were gone at 8:39 PM, and the schedule sleeps 12 AM to 7 AM each night.

*Chart: 23.5 working hours fit before the hour-40 target (build plan · clock time, sleep 12 AM to 7 AM)*

That leaves 23.5 awake hours: 3.35 on Friday night, 17 on Saturday and 3.15 on Sunday morning. Meals and breaks will take part of that, so scope for about 19 productive hours. Time after Sunday 10:09 AM is spare margin against the 48-hour limit; do not plan work into it.

| Phase | Window | Awake hours | Gate in one line |
| --- | --- | --- | --- |
| 0 Setup | Fri 8:39 to 9:30 PM | 0.85 | Repo, git identity and `.gitignore` verified; first commit |
| 1 Engine v1 | Fri 9:30 to 11:24 PM | 1.9 | Demo case returns `eligible` with D1, D3, D5 locally |
| 2 First deploy | Fri 11:24 PM to 12 AM | 0.6 | Same answer from the live URL |
| 3 Model extraction | Sat 7 to 10 AM | 3 | Model path and fallback path both return valid answers |
| 4 Fixtures and scorer | Sat 10 AM to 1 PM | 3 | Score 100 on every golden case |
| 5 Hardening and tester page | Sat 1 to 7 PM | 6 | Adversarial cases pass; tester page live |
| 6 Docs and release candidate | Sat 7 PM to 12 AM | 5 | Fresh clone builds; repo and live checklist items pass |
| 7 Final checks and submit | Sun 7 to 10:09 AM | 3.15 | Full submission checklist ticked |

**If time runs short, cut in this order:** tester page polish, depth of DECISION\_LOGIC.md, extra adversarial cases. **Never cut:** the output validator, PROMPTS.md, the named commit and the live smoke test. If the engine does not pass the demo case by Saturday 10 AM, ship the rule-based extractor and add the model call only after a passing deploy.

## Build phases and checkpoints

Claude Code works one phase at a time. At the end of each phase it stops, sends you a report and waits for you to reply “go”. A phase passes only when every gate check has actually been run and its output shown, so a failure surfaces within hours instead of at the end.

**Rules for Claude Code**

- Before a phase starts, restate its goal and gate in two lines.
- Run every gate command and show the real result. “Should work” never counts as a pass.
- A gate that cannot be run, such as one that needs a missing API key, is marked BLOCKED, not PASS.
- At the end of a phase: commit (authored by you), tag `phase-N-pass` only on a pass, add an entry to PROMPTS.md, send the report, stop.
- On a FAIL, name the failed gate, quote the error, give the likely cause and a proposed fix. Do not start the next phase.
- For a phase longer than 3 hours, send a short progress note at the halfway point.
- If a phase runs 50% over its planned time, say so and propose what to cut, using the cut order in the timeline section.

**Report format**

```text
PHASE <n> REPORT: <name>        STATUS: PASS | FAIL | BLOCKED
Done:          <what now works, in 3 to 5 lines>
Files changed: <list>
Gate checks:   <each check: PASS or FAIL, with the command and its output>
Not done:      <skipped or deferred items, and why>
Assumptions:   <anything decided without asking>
Commit:        <short SHA and the author line from git log>
Time:          <used vs planned>
You check:     <one or two things for you to verify yourself>
Next:          <next phase name; waiting for "go">
```

The tags make rollback quick: `git switch --detach phase-2-pass` returns to the last passing state without losing later work.

### Phase 0: Setup (Fri 8:39 to 9:30 PM)

- **Build:** repo `proofline`, Next.js TypeScript scaffold, `.gitignore` first, `.env.example`, LICENSE, README and PROMPTS.md stubs with the template, `tests/fixtures/` with the demo case, git identity and Claude attribution settings.
- **Gate:** `git config user.name` and `user.email` show your identity; `git log` shows no Claude author or co-author; `git check-ignore .env` confirms `.env` is ignored; `npm run dev` serves a page; the first commit exists.
- **You check:** run the `git log` format command from the Git identity section and read it.
- **If it fails:** fix the identity before any further commit.

### Phase 1: Engine v1, rules only (Fri 9:30 to 11:24 PM)

- **Build:** `parse`, rule-based extractor, `resolve`, `decide`, `evidence`, `validate`, the `POST /api/context-war` route, unit tests for the demo case.
- **Gate:** `npm test` is green; a local `curl` of the demo case returns `eligible` with D1, D3, D5; malformed JSON still returns a valid body.
- **You check:** run that `curl` yourself and compare it with the demo.
- **If it fails:** fix before deploying; a wrong engine on a live URL wastes the night.

### Phase 2: First live deploy (Fri 11:24 PM to 12 AM)

- **Build:** Vercel project from the GitHub repo, production deploy of `main`, environment variables set in Vercel settings only, deployment protection off, `scripts/smoke.sh`.
- **Gate:** the smoke script against the production URL returns the demo answer; the URL opens in a private window with no login.
- **You check:** open the URL on your phone and run the `curl` from another network.
- **If it fails:** common causes are deployment protection, a wrong route path or a build setting. If it is not fixed in 30 minutes, write the error into PROMPTS.md and sleep; Saturday starts with it.

### Phase 3: Model extraction (Sat 7 to 10 AM)

- **Build:** model call with structured output, temperature 0 and a hard timeout; fallback to the rule extractor on any error; API key in Vercel with a spending limit.
- **Gate:** the demo passes on the model path; with the key removed or a forced timeout, the fallback still returns a valid answer; paired cases for CGPA drops, backlog appears and draft becomes final pass.
- **You check:** rewrite one record in your own words and confirm the answer is still right.
- **If it fails:** make the rules path the default and put the model behind a flag, so a flaky model does not block later phases.

### Phase 4: Fixtures and scorer (Sat 10 AM to 1 PM)

- **Build:** all nine paired cases as JSON fixtures, `scripts/score.ts` using 40 + 120 × matches ÷ (submitted + expected), and the API contract tests.
- **Gate:** the scorer prints 100 on every golden case; no test returns an invalid response; rows that rest on our evidence assumption are marked in the fixtures.
- **You check:** read the scorer table and the fixtures for the two cases you find hardest.
- **If it fails:** log the failure and fix in PROMPTS.md; fix the rule, not the fixture, unless the fixture is wrong.

### Phase 5: Hardening and tester page (Sat 1 to 7 PM)

- **Build:** adversarial cases (outdated policy, misleading message, correction chain, other-drive policy), a response-time check, the tester page with motion as in the design section, redeploy.
- **Gate:** adversarial cases pass; the tester page runs the demo and plays the animation; reduced-motion mode works; the live smoke test passes after redeploy; response time is well inside `maxDuration`.
- **You check:** use the page like a judge: paste a case, change one fact and watch the answer flip.
- **If it fails:** cut tester-page polish first. The API gates matter more than the animation.

### Phase 6: Docs and release candidate (Sat 7 PM to 12 AM)

- **Build:** README, `docs/DECISION_LOGIC.md`, draft `docs/SUBMISSION.md`, PROMPTS.md review (keep failures, redact secrets), secret scan, tag `rc-1`.
- **Gate:** a fresh clone installs, tests and builds; no secrets in history; the README has every item from the repo section; the live URL runs the release candidate commit.
- **You check:** clone into a new folder and follow the README exactly as a judge would.
- **If it fails:** fix documentation gaps before sleeping; anything left becomes the first task on Sunday.

### Phase 7: Final checks and submit (Sun 7 to 10:09 AM)

- **Build:** fresh-eyes test of the live URL from another network, authorship check, commit SHA into the README and SUBMISSION.md, tag `submission-v1`, submit.
- **Gate:** every item in the submission checklist is ticked; the deployed commit equals the named commit.
- **You check:** open the repo and the live URL in a private window and confirm the submission form has the right links.
- **If it fails:** use the spare time before the limit, and push no untested changes after the tag.

## Tester page design

The tester page is built in Phase 5, after the API gates pass. It should look made by a person with a point of view, not generated from a template, and its motion should explain how the decision is reached. The page never changes the API result: it calls the same endpoint and only animates what comes back.

**Concept: the proof line.** The 30 records sit as index cards on a horizontal line. A decision is proven by pulling the cited cards onto the line, so the page shows what “the smallest set of records” means.

**Look**

- Warm paper background, near-black ink, hairline rules, square-ish corners.
- One signal colour, a vermilion, used only for cited evidence and the final stamp.
- No gradients, glassmorphism, glows, purple, emoji or stock illustration. No centred hero with a blurred blob.
- Type: a high-contrast serif (for example Fraunces) for headings and body, and a mono face (for example IBM Plex Mono) for record IDs and numbers. Two families, self-hosted through `next/font`.
- Copy is dry and precise. No “AI-powered”, “seamless” or exclamation marks. The headline asks “Which records prove it?”.

**Motion sequence** (about three seconds after Run, skippable)

1. The cards deal onto the line with a short stagger and a rotation of up to one degree.
2. A thin scan line sweeps across the cards.
3. Drafts and superseded records get an ink strike drawn through them and fade to 40%.
4. A proven disqualifier shakes once.
5. The cited cards rise, and an SVG thread is drawn between them.
6. The decision stamps in with a small overshoot and a two-degree tilt.
7. An evidence counter ticks up to the number cited, with the note “5 at most; every extra ID costs points”.

**Build rules**

- CSS transitions, SVG and the Web Animations API. No heavy animation library.
- `prefers-reduced-motion` shows the final state immediately.
- The demo case is preloaded in an editable JSON box with a Run button. A “Why” drawer shows the rationale from `?debug=1`.
- Keyboard accessible, responsive down to phone width, with only self-hosted fonts and no other external requests.
- If the animation and the API gate ever compete for time, the animation is cut.

## Risks and open questions

The biggest risks are an input shape we have guessed wrong and an expected-evidence convention we have assumed. Both are cheap to adjust if caught early.

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Field names in the judges’ request differ from our guess | Every case fails to parse | Tolerant parser with aliases; fail safe to a valid response; check the hackathon page for a sample payload |
| Expected evidence for `ineligible` and `insufficient_info` differs from our assumption | Lower evidence score on those cases | Isolate the rule in `evidence.ts`; adjust from any published sample |
| Model call is slow or fails | Timeout, no response | Hard timeout; rule-based extractor fallback; `maxDuration` set |
| Model output varies between runs | Same case, different answer | Temperature 0; structured output; decision made in code, not by the model |
| API key committed to the public repo | Key stolen, cost incurred | `.gitignore` first; `.env.example`; spending limit on the key; secret scan before the final push |
| Vercel deployment protection blocks judges | Live cases score zero | Disable for production; test in a private window |
| A later push changes the live commit | Named commit does not match what is deployed | Freeze `main` after the final smoke test; tag the release |
| PROMPTS.md looks reconstructed | Lower judge score | Log from the first prompt; keep failures and fixes |

**Open questions**

- What are the exact request field names and the exact submission deadline time? Check the event page and the submission form.
- Can one participant enter more than one track? If yes, Deception Challenge is the second target once Context War is frozen.
- What are the three judge criteria worth 10 points each?
- Are model-API calls at runtime allowed and affordable? The design works without them, using the rule-based extractor, at lower accuracy on unfamiliar phrasing.
