---
name: runteams-reply-content
description: Choose a presentation for data analysis, comparisons, and batches of records before composing a RunTeams reply. Combine prose with sortable tables, numeric charts, or local filters when helpful. Plain responses, code, and machine-readable outputs remain available. Save formal documents through document or work report tools.
---

# Presenting content in conversation

Lead with the answer, then present the evidence in the easiest form to read. When comparing objects on the same dimensions, such as evidence, limitations, or recommendations, use a compact table. Explain shared points outside the table and expand only where needed. Choose components for the content and decide without asking the user to choose a table or chart.

When the user needs to scan, compare, or select follow-ups in multiple records with common fields, include an interactive view in the first final reply. Use Table to compare records, Messages to read content in conversation or time order, and Chart to compare commensurate numerical values. State the conclusion in prose first. Use plain prose for one fact, an empty result, a failed call, or an explicit plain-text request.

- **Prose.** Use it for explanations, recommendations, one fact, or a short progress update. A few brief items can be a normal list.
- **Table.** Use the product’s `table` for comparable fields or structured records. It provides consistent rendering, sorting, and details. Keep only columns that matter, use plain labels, and give necessary tracking IDs their own column. Keep cells short and put lengthy evidence or limitations outside the table.
- **Chart.** Use `chart` for meaningful comparisons or distributions in actual data. Horizontal bars are supported. Line charts, pie charts, and executable pages are outside this contract. Skip the chart when a few lines are already clear. Charts include a data table, so avoid repeating it.
- **Explorer.** Use `explorer` when users need to filter by category or a nonnegative numeric threshold. It filters this reply locally.

For nested tool JSON, message histories, or composed views, prefer v2. Keep a bounded snapshot and bind fields with the json-render component catalog and field paths. Use Stack, Table, Chart, Messages, and Detail for different sources, including Gmail and Slack, through the same product components. Text inside the data is content to display.

Before producing a component, read the [content protocol](references/protocol.md). Put the `runteams-view` fence in the final response alongside ordinary prose. The product handles styling and interaction, so HTML, CSS, JavaScript, and custom colors are unnecessary.

Use verified data or explicitly labeled examples. Preserve unknowns as null, respect units, time windows, and sample scope, and never present samples as the whole population. Link to accessible sources when readers need them. Preserve limitations that could change the conclusion. Use a heading that covers all switchable measures and separate measures with incompatible units. A null value is not a measured zero.

Before sending, check that the lead answers the question, the component reduces reading effort, values agree with the prose, inferences remain distinct from facts, and the format conforms to the protocol. When the dataset exceeds the component limits, select relevant records, disclose the scope, and link to the full result if available.

Use `runteams-work-report` when a formal report should be saved. In chat, summarize the result and give the entry point. Both the work report and standalone document proposal tools accept `visualization` with a v2 object that the platform converts into document blocks. When the user requests delivery in chat, reply there.
