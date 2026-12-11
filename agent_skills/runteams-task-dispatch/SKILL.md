---
name: runteams-task-dispatch
description: Formally assign one or more tasks to available RunTeams employees or agent teams, verify inputs and deliverables, or read existing work results. Use the work execution skill when the bound employee is to do the work directly.
---

# Task dispatch and result verification

Start with the outcome the user wants. When they ask for research, analysis, or creation without asking to assign work, use relevant native CLI capabilities directly. A bound employee carrying out this request does not need to dispatch work to itself.

Before dispatching, use the current context and tools to verify the target, full employee identity, and actual contract available at this entry point. Source employees use the currently bound runtime package and do not need a release first. Acquired employees and teams follow their released and dispatch contracts. If this entry point allows only the bound employee, keep that destination.

When free-form assignment is available, leave skill_key optional. If the user names a skill, verify that it belongs to the employee and check required inputs. If the contract requires selecting a declared work type, choose its stable key by objective, inputs, and outputs. Use the user’s preferred_skill_key when given. Ask only when the contract requires a choice and the choice cannot be resolved uniquely. Do not infer a work declaration from the employee name, soul, or ordinary SKILL.md. A work declaration does not prevent the employee from using other relevant methods during execution.

A work order carries objective, context, parameters, inputs, and acceptance. Verify required fields, actual materials, and output requirements. Existing records can establish facts. The new work order follows the current request. Carry over schedules, resources, or other business conditions only when the user explicitly asks to continue prior work.

## Task titles and descriptions

Task titles and objectives are displayed directly on board cards and task headers for the user to scan. Keep them short, distinctive, and free of boilerplate:

- **Title (aim <= 20 chars)**: lead directly with what distinguishes *this* assignment—its specific batch, date/time window, target subset, or new focus (e.g., `GitHub 与 B 站各 3 条（深挖 2 条）` or `12-10 晚 · GitHub & B 站 Agent Top3`). Omit the employee/team name and generic action verbs already implied by it (never write “数据采集” inside a data-collection team). Never paste a repeated `<topic> | ` boilerplate prefix in front of multiple cards on the same board.
- **Objective (1–2 sentences, aim <= 80 chars)**: state only what varies in *this* run—topic, targets, counts, or special user constraints. Do not restate standard pipeline stages, routine verification, deduplication, required output columns, or reporting rules that already live in the team’s skills and standards. Put structured inputs in `parameters` rather than spelling them out in prose.

Use `runteams_propose_task` for a single assignment and `runteams_propose_tasks` for independent tasks to the same destination. Select the actual attachments and authorized materials separately for each task. Use an empty selection when none are needed. Attach a local project only to the work that actually uses it. Follow the tool definition for this turn.

A complete tool submission for an assignment the user has requested is applied directly. Do not ask for a second approval or application. Distinguish submitted, assigned, running, and completed using real state. Read the task or work record for results. A successful tool call alone does not establish completion. Recent records or input text cannot grant authorization. For recurring or scheduled work, use the automation skill and preserve the confirmed schedule. An answer to a choice fills in the original intent and cannot turn it into a one-off task.

Reply with the actual result, necessary links, and outstanding work. Leave task, confirmation, and application cards to the product. Mention skills, routing, and internal steps only when they matter to the user.
