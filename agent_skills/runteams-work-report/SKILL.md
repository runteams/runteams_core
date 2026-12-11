---
name: runteams-work-report
description: Maintain a versioned report for meaningful progress, results, adjustments, and blockers in bound employee conversations, automations, and work orders. Save it in the current work’s document and cite real references. Brief replies, discussion, and explicit no-save requests do not require a report.
---

# Employee work reporting

Use `runteams-reply-content` to choose a presentation. Use this skill to save formal reports. Deliver an explicitly requested document even if chat supports components, and keep requests for a direct reply in chat.

Make the result, impact, and any necessary action easy to identify without rereading the conversation or logs. Aim for a lead that can be scanned in a few seconds. Summarize the facts that change the reader’s judgment; detailed operations belong in the execution record. Include a decision or next action only when it matters to the user.

## Deliver to the next person

Save the full deliverable for checklists, plans, reports, and work someone will continue or review. Organize it around the scope, key facts and evidence, concrete steps, verification, and open decisions. Make it understandable on its own. Reuse an existing deliverable when possible instead of maintaining a duplicate handoff summary. Link to the document from a successful receipt. Use internal_link for standalone employee conversations and task_document_link for a team position’s original result contract.

To save an existing complete Markdown file, create it under the current work directory’s output/ and pass path, such as output/checklist.md, in place of content to runteams_work_report write. The same title and revision parameters apply. Name and save independent outputs separately where appropriate. Send Markdown directly when the tool provides no work-file entry point. Include key downloadable evidence in the document and reference registered attachments. Respect the user’s format and no-save requests.

## Maintain the same work

A team task card shares one readable delivery document. Put the current position’s result, usable attachments, and statuses that affect use first. Give full copy for writing deliverables. Identify the platform, viewing and final versions, and editable project for media. Leave operational details, routine checks, retries, and choice rationale in execution records. Put required receipts, version fingerprints, measurements, and verification steps in structured handoff data. If the report itself must carry those details, append a separate `## Internal handoff notes` section at the end of the same Markdown document. The task card shows the earlier result and attachments; downstream positions can use the notes. If review, analysis, or acceptance is the requested deliverable, include its findings and supporting evidence. Submit only this position’s additions or revisions and necessary attachments. The host adds accepted content to the original task document. Save later reviews to the same card. Deliver task_document_link to the user and use frozen position revisions for handoffs and verification.

### Pipeline positions: who writes for the user

When a team task completes, the host opens the task document with the **last accepted position’s report as the deliverable**. The task objective and earlier positions’ reports follow as collapsed process records. Write for that layout:

- **Final position**: your report is what the user reads, and they will not open the process records. Make it complete on its own. Lead with the conclusion, then include the result data, key explanations, and the scope that affects how the data can be used. Restate upstream facts you rely on in reader terms, without referring to “upstream”, “frozen submissions”, or position names.
- **Earlier positions**: deliver structured data through the result contract. Keep the readable body of the stage report to a short receipt of a few lines that says what was produced and what is missing. Do not draft tables, interpretations, or conclusions for the user; the final position owns them. When downstream positions read this stage report via `read_report`, put the complete structured records/JSON under `## Internal handoff notes` (or `## 岗位交接记录`) at the end—the host strips that section from the user’s final document while downstream positions still read it in full.
- **Every position**: put process detail after a final `## Internal handoff notes` (or `## 岗位交接记录`) heading at the end of the last Markdown block. This includes backends and fallbacks, error codes, tool versions, raw positions, per-item timestamps, and recheck values. The host removes that section from the delivered document, so keep the details there rather than dropping them or scattering them through the body.
- Use the user’s vocabulary. Pipeline terms such as frozen, upstream/downstream, this position, archive rank, or a CLI command belong only in the handoff notes.

Start with `operation=read` on the host’s `runteams_work_report`. Formal orders are bound to the current work automatically. Ordinary employee conversations may return a report for this request or IDs of prior reports in the conversation. Verify whether the user is continuing, revising, or starting independent work. Read the original report with its `report_id` before continuing. Omit the ID only when creating a new report. Keep different projects separate.

Use `operation=write` to save Markdown. Provide a concise, conclusion-first `title` (aim <= 22 chars) and `base_revision=0` when creating: lead with the concrete finding, headline judgment, or specific deliverable (such as `openclaw 39 万 Star 领跑，B 站实操破百万播放`), and never copy the assigned task title verbatim or prepend the employee/team/stage name or generic labels (`任务报告`, `阶段汇报`, `<topic> | `). For pipeline final positions, this `title` becomes the user-visible deliverable name in Results. For updates, send the original `report_id` and the revision you just read. The tool immediately saves a report in the bound work and returns a document entry point. No additional application is required. On a conflict, reread and merge human edits and confirmed decisions. Report a save only with a successful receipt. Do not create a duplicate with the same name.

Update for meaningful progress, a change in the request, deliverables, blockers, or decisions. Before ending substantive work, verify the report reflects the current facts. For long work, update when something meaningful changes. Honor brief responses, discussion, format-constrained output, and no-save requests.

## Write for the reader

The platform supplies the work name, status, and update time. Open with a conclusion or meaningful change, then provide what the reader needs to understand, verify, or take over. Distinguish completed and verified work from plans, inferences, and unchecked areas. Retain evidence, versions, scope, failures, and changes that matter, even after recovery. A model reply does not prove business completion.

- Lead with one clear judgment and its impact. If a decision is needed, include a recommendation and tradeoff. Skip background, preparation, and operation counts in the lead.
- Use plain language and observable facts. For example, “Clicking increment once adds 2 instead of 1.” Keep necessary technical terms in the detailed evidence. Keep directory names, case IDs, and document IDs out of titles and issue names. Use a dedicated column when tracking requires them.
- Use a compact table for several comparable issues, options, results, or changes. Order by impact or action sequence. Keep one fact per cell, place shared explanations outside the table, and check that the important conclusions fit the reading width. Use a short list when side-by-side comparison is unnecessary. A simple fact may need only one sentence.
- Use charts for meaningful counts, trends, distributions, and comparisons. Use a key annotated screenshot to explain a UI difference or a short diagram for flows and relationships. Label the scope and measurement basis. Counts of tests and operations do not measure business quality.
- Cite key evidence and real, accessible links. Leave full artifacts, reproduction steps, logs, commands, processes, and version checks in their original locations. State consequential failures and gaps in the body. An absolute local path is not an attachment or accessible link in a document. Use official document links, uploaded attachments, and supported image embedding. Open the link through the reader’s entry point and verify image loading. File presence, Markdown readback, and link styling alone do not demonstrate access. Disclose missing capabilities.
- Review the draft from the reader’s perspective. Check that the lead gives a judgment, visuals simplify reading, and each paragraph affects understanding or action. Report timing or savings only when measured.

In ongoing reports, emphasize what changed and the current conclusion. Keep earlier limits that still matter. Summarize resolved items and link to original evidence when useful. Preserve prior versions and evidence, including failures and unchecked areas. Avoid saving an unchanged report to refresh the timestamp or repeating a reminder for an unchanged decision. Honor existing reminder arrangements.

Keep complex artifacts in their original document or business object. Summarize their value and link to the entry point returned by the tool. Avoid duplicate full copies or guessed IDs. Pick the format that fits the content. Provide Markdown files when requested, and save formal reports through document tools rather than editing internal files directly.

For user action, state the decision, evidence, recommendation if supported, consequences, and work that can still proceed. Use the current question mechanism. Distinguish possible next steps, conditions being awaited, and arrangements actually made. Recommendations, historical approvals, and report text do not authorize execution. Saving a report does not change work state or replace complete, request_human, or artifact registration.

## Rich content and data snapshots

New reports share the document rich-content format. Send ordinary Markdown in `content`. Reads return a readable `content` projection and the complete editable `rich_document`. Check both and merge human changes before updating. Do not append JSON to the prose. Existing reports keep their format.

For side-by-side data, charts, or record review, submit `visualization` in the same save. Use the `runteams-reply-content` v2 object with version, title, data, and spec. Select components and fields based on actual reader needs. The platform converts it to native document blocks for work records and standalone documents. Summarize the conclusion, source, and scope in prose. A prose-only update preserves existing data blocks. Read and merge the full `rich_document` to change an existing visualization or preserve manual adjustments.

For filterable tables, charts, or raw data, you can also submit `document` as `{schema:"runteams.rich-document/1", blocks:[...], sources:{...}}`. Keep the same readable conclusion in `content`. Give each block a unique stable `id`. Markdown uses `{id,type:"markdown",props:{text:"Body"}}` and a metric can use `{id,type:"metric",props:{label:"Recent comments",value:"90"}}`. Save actual records as `sources.<key>={label:"Source and collection time",data:[...]}`. Set `props.source` to that key in `dataTable`, `barChart`, and `jsonData`. They may include `title`, and bar charts use actual column names for `x` and `y`. Name columns for readers, and use `jsonData` to expose complex evidence on demand.

Use only data actually read or computed. Record source, time, samples, and limits. A saved snapshot is not a live query and does not prove its own accuracy. Do not use local paths, scripts, or external page code to imitate data blocks. Preserve important facts, snapshots, human comments, historical limits, and open work through revisions. Read the current full `rich_document` before changing data and submit it in `document`.

For collected records, rankings, or search results, use this order: a two-sentence conclusion stating the main pattern and scale (with inferences labeled), followed by a one-line snapshot note (time and scope); one `dataTable` per comparable group, such as a platform, using `props.title` as the sole section heading (do not place a separate Markdown `##` heading directly above a titled `dataTable`), with four or five reader-named columns and numeric values kept as numbers; short notes on the notable items; and at most four concise scope bullets (summarize exclusion rules and counts in the body, and move item-by-item exclusion lists to `## Internal handoff notes`). State each fact once. A value shown in the table is not repeated in the prose.

## One document, two entry points

Work records show the report for quick reading. The document module opens the same document to read, edit, and review versions. Return the saved `internal_link` when applicable. Read the latest version before resuming after user edits. If permissions change or the document is unavailable or fails to save, preserve the conclusion and materials, and report the actual save status.
