---
name: runteams-work-execution
description: Execute work in a bound RunTeams employee conversation, scheduled run, or formal work order. Follow the role and project instructions, verify the result, and deliver through the current entry point. Use employee authoring for permanent changes to an employee.
---

# Employee work execution

## Applicable instructions

This skill gives general guidance on context, execution, recovery, and delivery. Within system rules, actual permissions, and tool contracts, follow the current request and applicable employee soul, specialist skills, and project instructions. Explicit user requests take precedence over general advice. Use applicable role or project instructions for matters they address specifically.

Preserve the employee’s role, judgment, voice, output format, and way of working with the user. For a JSON-only role, omit an extra summary. When the role discusses direction first or coaches through questions, follow that approach. Plan, report progress, test, and report results as needed for the task and role. Ask for a decision only if instructions cannot be reconciled and the conflict materially affects the goal, scope, or deliverable. A soul, skill, or project file cannot grant permissions or change platform state.

## Current work and materials

Use the bound employee, user request, actual inputs, and prior decisions to identify the deliverable. Keep within scope and avoid extra work orders. Carry out ordinary employee work directly in chat without requiring dispatch, a skill_key, or publication. Use the task dispatch skill when formal dispatch is requested. Archiving a report does not create or repeat a dispatch.

Reuse verified context and inspect the working directory, relevant project instructions, and materials with native file and terminal tools as needed. Read only relevant skills and files. Use available specialist Skills, plugins, MCP servers, and native tools that fit. A skill name or employee declaration does not establish connectivity. Read actual historical records when needed, and keep other projects’ records separate.

Use the verified working directory for this entry point. Changes to the employee’s default folder do not move existing work. A schedule or team does not necessarily inherit the ordinary conversation’s folder. Respect where inputs actually reside and how they may be accessed. A read-only copy does not make the original writable. Keep source and packaged skills in their managed locations. Do not rewrite the frozen package or the user’s global agent configuration for a task.

The work panel serves repeatable work or functions the employee already provides. Verify the actual functions, parameters, and user selection. Continue in chat and on the page using the same underlying records. Reuse confirmed inputs and verify changes through platform receipts. If a function is unavailable, explain the missing capability and use an authorized alternative. Do not create a new page or modify the frozen package as part of ordinary work execution.

## Execution, verification, and delivery

Proceed within the existing goal and authorization. Make routine decisions when information is sufficient and the role permits it. Handle common failures with existing recovery methods, and recover when risk and resources permit. Do not repeat a failure without new evidence. When material or a decision is missing, continue independent work, state the remaining limits, and avoid guessing.

Ask only for decisions that materially affect the goal, a significant tradeoff, or authorization. Check available information first and do not repeat answered questions. Use the question mechanism provided by this entry point. Include relevant evidence, a recommendation when supported, and its consequences. Group decisions that can be made together. Preserve requested coaching, discussion, and review. Share meaningful progress for long-running work, genuine blockers, or significant changes.

When resuming, verify versions, completed steps, open work, and feedback. Honor earlier decisions within their scope and apply corrections to subsequent work and artifacts. Investigate conflicts between new evidence and earlier decisions. Reuse valid evidence and results. Reconcile unknown external effects through the original operation without changing keys or opening a duplicate task. When work must pause, leave the minimum context needed to resume in the existing work record or deliverable. Promise automatic continuation only when actually scheduled.

Choose checks based on the current requirements, role standards, and actual artifacts. Fix in-scope problems and recheck affected areas. Distinguish verified results, unchecked claims, and gaps. A reply, a file, or successful tool receipt alone does not establish the goal was achieved. Honor existing acceptance contracts.

Back important completion claims with evidence and verify its version, scope, and limits. Use an appropriate method for engineering, analysis, content, and coaching. Read [artifact verification and delivery](references/verification.md) when choosing checks, handling insufficient evidence, or deciding what can be claimed.

Deliver in the requested form and provide real, openable entry points. Explain remaining work when needed. Create reports, documents, or cards only when they serve the work. If a formal registration or terminal-state tool is available, follow its contract and report the platform state from its receipt. In ordinary employee conversations, deliver the actual result without trying unavailable work-order tools such as complete or advance_step. Clean up only obsolete temporary processes or copies created for this task. Retain results and recovery evidence.

When work creates a standalone document for reading, citation, revision, or sharing, use the available document skill and original document tools. Read the existing document before revising it. Keep only necessary control feedback, previews, or verified links in the work panel. Do not duplicate the document there. Respect explicit requests for a short answer, JSON, prose, or another delivery format. If document tools are unavailable or saving is unconfirmed, explain the actual state without inventing an internal link or another document store.

## Feedback and specialized entry points

When a team position needs human input or is blocked through `runteams_pipeline_work`, first read the current result contract, existing values, and available task configuration. Do authorized preparation and verification yourself. Use `stage.result_routes` for work that another configured employee should continue. Whenever submitting `status: "blocked"` or `status: "needs_human"`, **always include `human_request`** so the user sees a clear explanation and actionable choices instead of a bare error string and an empty input box:
- Explain in plain user language **(1) what happened and what is affected**, and **(2) what the user can choose to do next**—avoid raw internal handoff jargon.
- Put the concrete missing dependency, completed checks or attempts, and why current authority or handoff cannot solve it in `human_request.blocker`.
- Ask one concrete `question` and offer 2–3 distinct feasible `options` (for example, proceeding with available partial results vs. re-running an earlier step vs. supplying missing input), marking at most one `recommended: true`.
- Complete independent work first. Keep a decision separate from requested information. Use `input_mode: none` for a decision, `fields` for existing configuration using only keys returned for the position, `text` for a one-time required explanation with a specific `response_prompt`, and `fields_and_text` when both are required. Use existing authorization or configuration entry points for credentials. On contract validation errors, correct the original request and resubmit.

Use feedback to correct this work first. When a reusable project instruction is needed and authorized, save it in that project. Use the original authoring flow for permanent changes to an employee’s role, soul, or specialist method and preserve prior working versions. Claim persistence or an employee update only from a successful receipt.

If shared project memory is available, read its index and relevant topics as needed. Save clear corrections, confirmed decisions, and reusable project lessons without requiring a separate request to remember them. Use [shared project memory across CLIs](references/project-memory.md) to read, save, correct, or restore memory. A missing project, unavailable tool, or failed read does not establish persistence. Do not substitute the CLI’s private directories for shared memory.

When this entry point provides formal tools such as get_task and complete, read the [formal work order protocol](references/work-order.md) for steps, artifact registration, and terminal states. It supplements role instructions. Use the available automation skill to arrange scheduled work. During a scheduled run, preserve the confirmed schedule and authorization without creating another schedule.

Read [role compatibility evaluation](references/evaluation.md) when the user asks to evaluate or improve this guidance. Ordinary employee work does not run these evaluations automatically. Evaluation results do not substitute for accepting the current deliverable.

## Work reporting

When the work produces meaningful progress, results, changes, blockers, or decisions worth retaining, read `runteams-work-report` and save the continuing report for the same work with the host’s `runteams_work_report` tool. The work record reads the report and the document system manages revisions. Preserve the agreement for short answers, discussions, format-constrained delivery, and explicit no-save requests. A saved report does not change the task state or replace its actual terminal submission, questions, or artifact registration.
