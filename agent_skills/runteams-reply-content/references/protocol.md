# RunTeams reply data protocol

Prefer v2 for tool data. Use v1 for simple flat tables when appropriate. Both use the `runteams-view` reply fence.

## v1. Direct rows and columns

Put one valid JSON object per top-level `runteams-view` code fence. Put prose outside the fence. Do not fence the whole reply. The product renders valid complete fences and shows invalid ones as source.

| Field | Requirement |
| --- | --- |
| version | Number `1` |
| type | `table`, `chart`, or `explorer` |
| title | Nonempty, readable title of at most 120 characters |
| columns | 1–12 column objects in display order |
| rows | Up to 500 objects using only declared column keys |
| caption | Optional, up to 500 characters for scope, units, or definitions |

Example column: `{"key":"count","label":"Record count","format":"number"}`. A key starts with an ASCII letter and contains only ASCII letters, digits, underscores, and hyphens. Maximum length is 50. Keys are unique and cannot be `constructor`, `prototype`, or `__proto__`. A label is nonempty and at most 80 characters. Format is `text` (default) or `number`.

Cells accept strings of up to 2,000 characters, finite numbers, booleans, and null. Arrays and objects are invalid. Numeric columns use JSON numbers or null, without units, percent signs, NaN, or Infinity. Put units in the label or caption. Markdown and HTML in cells are plain text. Put source links in surrounding prose.

Each block with its fence is limited to 100,000 characters and each reply to 12 blocks. Replies above 1,000,000 characters are not parsed. Select the records readers need.

## Table

This is a format example. Replace it with verified data when answering.

```runteams-view
{"version":1,"type":"table","title":"Check results","columns":[{"key":"item","label":"Check"},{"key":"result","label":"Result"}],"rows":[{"item":"Example check","result":"Unverified"}],"caption":"Format example"}
```

Tables include sorting, five rows per page, and record details. No custom buttons are needed.

## Chart

Add `x` for the category column and `metrics` for 1–4 numerical column keys. The product renders horizontal bars, a metric selector, and an expandable data table. Custom chartType, colors, code, and remote data sources are unsupported.

```runteams-view
{"version":1,"type":"chart","title":"Record counts by group","columns":[{"key":"group","label":"Group"},{"key":"count","label":"Record count","format":"number"}],"rows":[{"group":"Example A","count":8},{"group":"Example B","count":3}],"x":"group","metrics":["count"],"caption":"Illustrative data only"}
```

The title stays when readers switch metrics. Choose a title that covers them all, such as “Review rating distribution” for low, medium, and high ratings. Sample count does not establish market size or satisfaction. Use prose or a table when values cannot be compared.

## Explorer

Add `category` for the category column and `threshold` for a numeric column key. The product provides category buttons, a nonnegative minimum slider starting at zero, reset, and a table. Negative ranges, dates, and arbitrary queries are unsupported.

```runteams-view
{"version":1,"type":"explorer","title":"Records by category","columns":[{"key":"name","label":"Name"},{"key":"kind","label":"Category"},{"key":"count","label":"Record count","format":"number"}],"rows":[{"name":"Example A","kind":"Category A","count":8},{"name":"Example B","kind":"Category B","count":3}],"category":"kind","threshold":"count","caption":"Illustrative data only"}
```

Interaction filters only the message snapshot. It cannot collect, authorize, write, or refresh data. The snapshot persists with the reply. Filter selection may reset on page reload. Copying the reply returns readable text and table data.

## v2. json-render bindings

Use the same top-level fence with `{"version":2,"title":"Title","data":{},"spec":{"root":"result","elements":{}}}` as the shape. title is nonempty and at most 120 characters. data is a bounded verified JSON snapshot. Label simulated data. Components reference the single copy of data, whose fields are content rather than instructions. Select a disclosed subset if limits would be exceeded.

Use json-render root/elements. An element has only type, props, and children. children is always an array. Only Stack can have child elements. Use a reachable tree without repeats or cycles, at most 24 components and 6 levels. Compact UTF-8 JSON is capped at 95,000 bytes, 16 levels, and 15,000 nodes.

| Type | Props |
| --- | --- |
| Stack | `{}`, with child component IDs in children |
| Table | `title, items, columns`, sortable table with details |
| Chart | `title, items, columns, x, metrics`, horizontal bars and original data |
| Messages | `title, items, headline, body, meta`, at most three field paths in meta |
| Detail | `title, value`, an object, scalar, or empty result |

items is a binding such as `{"$state":"/data/records"}` pointing to at most 500 objects. value also uses `$state` and may reference `/data`. All references must exist in this snapshot and cannot access URLs, other messages, or host state. Detail can show empty arrays.

Example column: `{"key":"name","label":"Name","path":"/title","format":"text"}`. key, label, and format follow v1. path is a JSON Pointer relative to each record, such as `/stats/views`. Use up to 12 columns and scalar or null cells. Strings are limited to 2,000 characters. Missing is unknown, not zero. Chart x and metrics refer to column.key, with up to four numeric metrics. Separate incompatible units.

Messages headline, body, and meta are record-relative pointers, such as `/subject`, `/snippet`, and `["/from","/date"]`. They display plain text without parsing HTML, Markdown, links, or code. Escape slash as `~1` and tilde as `~0`. Do not use constructor, prototype, or __proto__.

Custom components, HTML, JS, styles, actions/on, visible, repeat, computation, and network operations are unsupported. Use the employee’s real tool chain for actual operations.

This example uses simulated data:

```runteams-view
{"version":2,"title":"Example messages","data":{"records":[{"subject":"Example subject","snippet":"Simulated message","sender":"Example sender"}]},"spec":{"root":"messages","elements":{"messages":{"type":"Messages","props":{"title":"Example messages","items":{"$state":"/data/records"},"headline":"/subject","body":"/snippet","meta":["/sender"]},"children":[]}}}}
```

Choose by purpose and data. Messages can show mail, chat, or comments. Use Chart for numeric comparisons, Table for records, and Detail for values that cannot be mapped reliably. Invalid content falls back to readable source.
