# Pomóż mi wrócić — task-manager-notion

Source doc: .ai/specs/2026-12-11-pomoz-mi-wrocic.md
Status: in-progress
Claim-Run: b334951b-0593-475d-95b4-8a7628c9a7a5
Engine: om-auto-create-pr (steps: 12, --loop: no)

## Goal
Implement task resumption with private user OpenAI key, saved sourced summaries and transactional invalidation.

## Scope
Cross-repository backend and frontend changes per Source doc. No deployment, no automatic merge, no real user key required for tests. Companion PR is tracked separately.

## Implementation clarification
GET /api/habitica/tasks/:taskId/resumption/task provides the live task description as an authorized source without widening ProgressPage. It is an additive detail of the spec source-opening requirement, covered by ai-source.test.ts. Readiness creates indexes explicitly when autoIndex:false.

## Risks
100% full-source coverage required. Mongo replica set required for transaction paths. Manual model-quality pilot requires user data/key and is an enablement gate, not permission to contact OpenAI in tests.

## Progress

PR: #2
Claim-Lock-SHA: 95ca9bca5f916f5b13672b702b7ad5fb71193aec
Claim-Comment: 7626619657
Companion PR: https://github.com/MichalZmu/task-manager-notion-frontend/pull/4

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase P1: Bezpieczna podstawa OFF

- [x] P1.1 Characterize existing journal and Habitica settings — 229440b
- [x] P1.2 Models, transactions, indexes and configuration — ecd5c16
- [x] P1.3 Encrypted user credentials and settings endpoints — 538218b

### Phase P2: Kontekst i ochrona danych

- [x] P2.1 Transactional journal and Habitica invalidation — a91866f
- [x] P2.2 Detailed Habitica context and source entry — b83799d
- [x] P2.3 Saved result reads, deletion and freshness — 21eac48

### Phase P3: Generowanie i UI

- [x] P3.1 OpenAI adapter and claim/finalize — 64639a9
- [x] P3.2 Concurrency and failure integration coverage — c3ff65c
- [ ] P3.3 Settings, journal UI and static demo

### Phase P4: Dostarczenie

- [ ] P4.1 Full validation and companion E2E
- [ ] P4.2 Operator docs and quality pilot handoff
- [ ] P4.3 Archive capability Delta
