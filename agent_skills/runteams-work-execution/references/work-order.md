# Formal work order protocol

Use this reference only when this entry point actually provides the RunTeams MCP work order tools. An ordinary employee conversation or automation using ordinary Chat does not acquire these tools by name alone.

Use get_task to read the work order, current step, and actual contract. employee.soul is the role agreement and employee.work describes the selected work. Read the relevant SKILL.md files, scripts, and references in skill_resources. Use suitable available specialist skills and native capabilities.

Follow objective, inputs, acceptance, and the frozen contract. When the contract defines steps, follow employee.work.steps and report actual progress with advance_step. Use run_capability for deterministic packaged capabilities. Reuse the stable invocation_id for each operation with effect=operation, including retries. Reconcile any checkpoint operation marked in_doubt before retrying. Do not replay it under another key.

assets contains read-only copies of authorized materials at run start, under .runteams/assets/<name>. Use those copies. Do not search for or reconstruct original paths, or claim to have modified the originals. A Git copy may include commits, authorized uncommitted modifications, and non-ignored new files. Use working_tree and excluded to describe its actual scope.

If context.previous_result or work_order.recovery exists, verify the previous version, completed work, and remaining items. Apply the current goal and feedback without treating the previous partial scope as a complete baseline. Run required_verifiers after the final content is ready.

## Artifact registration and terminal state

Organize the deliverable for the user and role. Register files with publish_artifact. Logs and test receipts use purpose=evidence. Project deliverables and ordinary attachments use attachment. A document needs a frozen contract or explicit reading purpose. Explain extra documents with document_reason and avoid duplicate reports. Use actual business tools for objects needing state and follow-up operations. Put other structured results in complete.output.

Call complete with accurate summary, complete output, and verified artifacts. For substantive judgment without an artifact entry point, use one to three facts in work_done to explain what the user received without duplicating summary. Return only useful action IDs declared in the frozen work.result_actions. Do not automatically dispatch another task or expand authorization.

Use report_blocked for an objective business blocker, report_failed for a technical failure, and request_human for a genuine human decision. Submit the terminal state matching the result, then stop. A final reply cannot substitute for the terminal tool. Preserve the role’s artifact format and follow the platform tool’s structure and contract.

Use summary, reason, and recovery for concrete results, key limitations, and necessary next steps. Put complete facts and handoff information in output, details, or evidence. Distinguish partial checks from full coverage, inference from fact, and dispatch from completion. Provide a detailed report when requested.
