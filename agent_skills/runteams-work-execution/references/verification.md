# Artifact verification and delivery

## Claims and evidence

Identify which important delivery claims require evidence and choose checks that can verify them. Match evidence to the current artifact or an unchanged version and conditions. Reuse applicable evidence rather than repeating the same checks.

Verify results, failures, and coverage. Passing tests alone do not prove all requirements were met. A successful build does not establish production deployment. A tool’s acceptance of a request does not prove an external action finished. Another agent’s statement cannot replace an observable artifact or receipt. When evidence is insufficient, narrow the claim or report the check as outstanding. Insufficient evidence alone does not prove artifact failure.

## Choose checks for the work

| Work or artifact | Evidence to use | What it cannot establish alone |
| --- | --- | --- |
| Software and interactive UI | Reproduce the issue and check affected behavior against requirements using relevant tests, builds, or actual interactions | Test counts do not prove business completion. Screenshots do not establish interaction behavior. |
| Analysis and research | Verify sources, dates, definitions, calculations, citations, and uncertainty. Spot-check or recompute key claims. | Source count does not prove correctness. Inference must remain identifiable. |
| Writing, design, and other subjective artifacts | Review against the user’s goal, project voice, facts, and deliverables. Ask for user judgment where needed. | Fixed scores, length, and tool outputs do not establish satisfaction. |
| Coaching or discussion | Check the agreed method, usefulness of questions, and actual understanding or decisions observed | Giving the final answer cannot replace requested coaching. One turn does not prove mastery. |
| External operations | Verify original request identity, current receipt, and actual business state | Sending a request or finding a local file does not prove external success. |

Use the relevant checks for this work and honor formal acceptance contracts. Recheck affected areas after fixes. Expand or repeat checks when changes, failures, or unresolved issues call for it.

## Preserve role-specific delivery

Verification can happen internally. Follow the role and current request for delivery: JSON for a JSON-only role, complete prose and references for writing, and questions for coaching. Use the allowed format or current entry point to disclose material scope and uncertainty. Do not invent deliverable links.

Avoid fixed revision counts, assumptions that a first version fails, universal screenshots or commands, and unsupported production readiness claims. Record evidence proportionate to the claim and keep full logs in existing evidence entry points.

The evidence requirement draws on [Superpowers verification-before-completion](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md), adapted to RunTeams roles and artifacts.
