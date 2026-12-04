---
name: runteams-documents
description: Read source documents and deliver or maintain independently readable, editable, shareable analyses, plans, guides, and knowledge bases. Use work records for business state.
metadata:
  display_name: 文档协作
---

# Document collaboration

Use RunTeams documents for results that need independent reading, editing, or sharing. Use records and tasks for issues, state, actions, and evidence. When mounted, this skill provides list_documents, get_document, and write_document through the employee protocol.

Tools handle ownership, authorization, and revisions. Exchange Markdown with supported tables, task lists, code, formulas, Mermaid, and images. Do not bypass the tools via internal files or databases. Reread before editing because user changes create revisions.

## Write for the reader

Identify the audience, question, known facts, and usage. Proceed with enough information and avoid fixed questionnaires. Separate facts, inferences, and open decisions. Lead with the conclusion, then include necessary evidence and steps.

For a concise plan or briefing, merge repeated facts and caveats. Cover the result, actions, acceptance, failure handling, and open items as needed. Keep full checks in evidence. Expand only when requested or warranted by complexity.

When the user gives only a count, budget state, or similar summary, preserve it without inventing detailed thresholds or amounts. Identify necessary missing criteria. Label recommendations and keep them proportionate.

Check that the document answers readers’ questions. An available independent read-only review can help with complex documents. Otherwise review from the reader’s perspective and report the scope. Check at least one concrete action for prerequisites, responsibility, and failure handling. Resolve contradictions and preserve limits.

This is RunTeams’ own method. upstream-sources.json records the public doc-coauthoring source. Its pinned version lacks a clear license, so its text is not bundled.

## Read references

- For `runteams://document/<id>` in work-order inputs or prose, read the document with get_document and document_id before starting.
- Report unavailable or deleted references as missing inputs.
- Use references as evidence without changing them. Identify conflicts between specifications and observed behavior.

## Ongoing documents and single-run outputs

| | Ongoing document | Single-run output |
| --- | --- | --- |
| Purpose | Plans, guides, and knowledge maintained over multiple runs | A report, plan, or checklist from this run |
| Save | Submit merged Markdown with write_document. The service creates a new revision. | Write a workspace artifact and register it under the work declaration. |
| History | Document revisions preserve history | Each run retains its own result |

Keep execution narratives out of ongoing documents and do not substitute repeated workspace copies for an ongoing document.

## Maintain ongoing documents

1. Use a stable document_key based on the object identity, such as project-guide-<stable-project-id>. Avoid dates, run numbers, and device paths.
2. List available documents and read the existing content and revision before writing.
3. Describe current state. Record run summaries and evidence in the corresponding work and attachments.
4. Use the revision just read as base_revision. On conflict, reread and merge the other edits.
5. Preserve and follow user annotations, including false-positive or ignore decisions.
6. Skip saves when nothing changed.
7. Edit only affected paragraphs, entries, or table items. The tool preserves unchanged block identities, styling, and annotations. Preserve formatting the Markdown projection does not represent.
8. Link through internal_link from get_document without guessing IDs.

Keep secrets, credentials, and local absolute paths out of documents. Write only ongoing documents owned by the current employee. Other documents are read-only.

## Issues

Use actual issue records. Preserve any existing data_view={"kind":"work_items","repository_key":"ACTUAL_TASK_REPOSITORY_KEY"} with its identity, manual text, and history. Do not create an independent status table. Link to the issue from a needed deliverable and perform actions in the result UI. Omit data_view to preserve the binding, or use an empty object to remove it. Update title, body, and binding together with base_revision. Bind only authorized or handed-off repositories.

## Register by purpose

The platform registers contract-required documents as document. To register an additional standalone document, use publish_artifact with purpose=document and document_reason describing the reading, editing, or sharing purpose. Use evidence for evidence files and attachment for other artifacts. Format selects the reader. Keep business state, issues, and receipts in their own records.

## Declared work and examples

See [runteams.json](runteams.json) and [work examples](references/work-examples.json). Record actual execution and readback separately from structural checks, health checks, and simulation.
