# Author local MCP Apps

Use `runteams.creator-project/2`, `runteams.dependencies/2`, and `runteams.release/2`. Employees retain the existing employee and skill package format, source ZIP, revisions, permissions, and publication receipts.

## Bundled executables

Only declare `native_tools` on the employee or team entry that needs the executables.
For a chat `submit` with no `native-tools/` files, the host downloads the declared
catalog releases and notices from GitHub for the author's platform, verifies them
and saves them inside the asset. No system install is required. If retrieval fails,
keep required pins and report the missing dependency. Do not drop it to make validation pass.
For offline authoring or other target platforms, supply the complete bundle:
imports and existing payloads are validated as supplied, without downloading replacements.

## Name employees and agent teams

Keep names the user has chosen. If the name is undecided, use the work users want to assign and words they recognize. “Software Localization Specialist” signals expertise in a directory, while “Review UI translations before release” starts a specific assignment.

Before saving, verify the asset entry name and how it refers to itself in the introduction. If the project is named after this asset, update both. Preserve other assets’ names in a multi-asset project.

## Choose employee starter questions

Choose 2–3 typical tasks users would independently assign based on actual deliverables. An SEO role might offer “Review a site audit”, “Check keyword ranking changes”, and “Organize saved keywords”. A localization role might offer “Review UI translations before release” and “Translate copy for a new feature”. Language direction comes from the assignment.

Review the titles together from a first-time user’s perspective. Merge steps of one task. Make each title a short request and use the full prompt to specify the desired result. Leave case-specific material for the user.

Define starter questions in work.examples in the skill’s runteams.json. Count across all of the employee’s visible skills. Supply title and prompt. Choose a skill schema icon such as search or edit or omit it for spark. Provide a complete title and prompt in both Simplified Chinese and English. Put the original in title and prompt and the other language in translations.en or translations["zh-CN"]. Preserve the same deliverable and variables. For example, “检查上线前的界面翻译” and “Review UI translations before release” are corresponding labels. The click populates a draft in the UI language for the user to edit and send.

## Agent team source and builds

entrypoints.pipelines can reference up to 64 runteams.pipeline-source/3 JSON files. Each includes pipeline and employees. Optional stable keys must be unique within the project. Use entries such as `{"ref":"reviewer","source":"employees/main.json"}` to reference employees in the same project. Use employee_ref and the actual packaged skill_key for a position. Approval positions do not bind an employee. Use positions, states, edges, when, and parameters for routing. Optional pipeline.team_standard is guidance shared across employee positions, with a limit of 12,000 characters.

## Lead-and-members team source

entrypoints.teams can reference up to 64 runteams.team-source/3 JSON files (default none). Each includes `team` (name, description, quick_questions, lead, members with key/name/description/instructions and an optional employee binding, playbooks, limits) and `employees` entries like `{"ref":"reviewer","source":"employees/main.json"}` for members bound to packaged employees. A team has one lead who plans and delegates to members working in parallel; it has no positions, edges or approvals. Call `schema` with kind=team for the exact shape and `create_team` (name, quick_questions, members, optional instructions) to save a new team directly. Team portable assets use runteams.marketplace-team/v1, which also carries avatar, workspace_background, configuration and automation_templates like other source assets; employees with third-party dependencies cannot be bundled into a team.

### Team starter questions

Choose 2–3 independent assignments for real team scenarios. A multilingual release team could review pre-release translations or prepare multilingual copy for a new feature. Keep steps of one assignment under the same entry. Describe the result in the full prompt and let the user supply materials, direction, and scope. For an empty team without a goal, focus on defining its purpose and configuring work entry points.

Use the same title, prompt, translations, and optional icon contract as employees. Within each language, titles and prompts should be distinct. Pass quick_questions to create_pipeline. For SDK source, write pipeline.quick_questions. Clicking fills a draft in the team conversation.

### Routing and delivery

The optional pipeline.intake_guidance is limited to 8,000 characters. When a team conversation receives a new assignment, read the contract, inventory materials under this guidance, and propose the complete batch. Existing task actions and manual cards use their current entry points.

The compiler checks references, skills, start nodes, reachability, duplicate conditions, and cross-position fields. Native graph rules support configured return edges. Define the business object and completion criteria first. employees lists all members. positions contains positions traversed by a card. Create an edge only when another position takes over a deliverable. Put internal steps in the same employee’s skill. Name states for business outcomes. Handle missing input, login, and temporary failure in the current position. Abandonment requires an explicit business decision. Scheduled reviews and updates can operate on existing cards without changing their business state. Check the primary finish, independent triggers, return paths, and required approvals.

Each task card delivers one continuously updated document. Put reusable finished output, attachments, and conclusions there. Frozen position submissions support handoff, return, and audit. Use pipeline.delivery to select sections, ordering, or sources. Append scheduled observations to the same document.

Local source skills can declare followup_pipeline as the same-project team entry path and followup_state as a key in the applied graph. During a schedule, use runteams_work_report followup_list and followup_read to read original cards and frozen revisions. Add observation time, source, metrics, explanation, and base_revision with followup_append. Each schedule occurrence can append at most one observation per card.

Local and desktop builds produce runteams.conversation-employee/v1 and runteams.conversation-pipeline/v1 runtime directories. The team references employee source paths in the same directory. Builds do not install separate employees or include device settings or work materials. Checking, import, and build do not start work. Local execution supports draft positions, conditional routes, returns, and human decisions through existing employee initialization, configuration, and authorization without requiring publication. Older teams without routing_policy keep route/status/exception/always precedence. Parameter handoffs use source, writers, and visible_to with object JSON Schemas.

At a position, runteams_pipeline_work read provides current inputs, output contract, and authorized report references. submit takes the original WorkResult with a stable operation_id. read_report reads the frozen handoff revision. When the same work revisits the same position and exact employee binding, it can read its own prior submitted fixed reports. Prior output does not become a current parameter or grant permission to overwrite reports or read other work. The host validates and advances the task. An employee cannot dispatch separately or make a human decision. Ordinary Skills without a work declaration can submit a summary and object result. Save reports through runteams_work_report. Report prose does not change work state.

Perform available authorized work before requesting human input. Use result.human_request for a specific question and one to four feasible options. The user may choose and supplement an answer. An option can declare configuration_fields using only keys from stage.feedback_configuration_fields. The host validates nonsecret configuration visible to that position. blocked and needs_human can include feedback. completed can include it only if the actual matching route ends at wait-for-input. This preserves completed investigation while waiting for genuine user input.

New teams use flow-order. Completion and approval follow shared board_order, with undeclared entries appended in declared position order. State columns are excluded. The final position moves to the sole completion column, or completes in place. Personal ordering and hidden columns affect display only. Explicit business outcomes take priority over generic completion routing. Failure, blocked, human input, and return use explicitly configured routes. Drafts may save with broken destinations or an unreachable upstream dependency, but the graph must be corrected before run or publication. status-first and flow-order may route completion, an explicit completed outcome, or approval to complete-here. The card completes in its position and keeps its deliverables accessible.

Pause and let execution settle before atomically applying updates to all positions and unfinished work, then start. Saving source or configuration does not switch the applied version. Preserve completed facts, unknown sends, and independent employee bindings. The build only generates runtime inputs. [Local team code](../../../runteams_core/pipelines/) owns states and receipts. A formal release uses the explicit release build and freezes the complete employee releases. Source and isolated verification exist for publication, acquisition, programs, workspace, and work admission. Cloud candidates, installed-client coverage, and complete version-update integration require their own verification.

### Team program attachments

A team can declare a complete MCP program without creating an employee or additional Skill.

```json
"programs": [
  {"key": "dashboard", "source": "programs/dashboard"}
]
```

Place programs at the top level of runteams.pipeline-source/3 beside pipeline and employees. Use the MCP layout under programs/dashboard/mcp/, including manifest.json, server.cjs, optional UI and assets, and locked dependencies. key and source are unique within a team. Existing path, syntax, and complete dependency checks apply. A team program is not injected into employees and does not start during check, import, build, or work admission.

The local runtime directory stores attachments in pipeline_programs by source entry. Portable program_bundles freezes the same MCPB bytes, size, digest, key, and source. Standalone artifacts remain in the signed manifest and must match source even if separately resigned. Shared programs retain each team’s ownership. Use the existing workspace, authorized data, and admission mechanisms.

### Team configuration and authorized data

Employees and teams can declare directory_path to select a local directory. Read the selected path through its configuration key. Leave optional settings empty for default behavior, and keep device paths out of the declaration. Bundle distributable resources separately.

Optional top-level configuration in pipeline-source/3 uses runteams.employee-configuration/1 and its field, requirement, and validation rules. Declarations ship with source and portable release. User values and approvals stay on device. Team settings, employee settings within a team, and independent employee defaults are separate.

A team program binds only to its workspace conversation. Before first run, pause, apply, and start the whole team, then explicitly enable the program in its trusted host. Opening, reading, or importing does not execute code. Saved source or configuration is a draft and the runtime uses the applied program and settings. Missing required values keep a failed update paused.

Use the existing MCP client, Apps bridge, native confirmation, receipts, and unknown-outcome protection. Conversation support uses the available Codex approval path. Other channels remain subject to their approval capabilities. The backend is /api/chat/<id>/pipeline-mcp with existing origin, account scope, binding, and enablement checks.

An authorized Node program receives RUNTEAMS_PIPELINE_HOST and RUNTEAMS_PIPELINE_CAPABILITY for the active host, without model or account credentials. POST JSON-RPC 2.0 with the capability bearer token:

```js
async function pipelineHost(method, params) {
  const response = await fetch(process.env.RUNTEAMS_PIPELINE_HOST, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.RUNTEAMS_PIPELINE_CAPABILITY}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method, params })
  });
  const reply = await response.json();
  if (reply.error) throw new Error(reply.error.message);
  return reply.result;
}
```

| Method | Arguments and results |
| --- | --- |
| configuration/read | Use {} and receive applied values, states, and resources. Resources include connected services and managed collections. |
| data/call | Use {operation:'list'} for aliases and schema. Supports query, read, upsert, upsert_many, and receipt. resource accepts only authorized team aliases, not arbitrary collection IDs, permissions, or employee identities. |

Collections preserve existing records, versions, stable business keys, operation_id, transactions, and receipts. Writes identify the actual team, program, and chat. Only declared managed_resources are managed. The host handles write leases. Employee leases and contracts remain separate.

Write only during an authorized invocation. Discovery and page load have no write permission. Pause stops the team program and in-flight confirmations and requests. Update after confirmed stop. Old connections, pages, and closed programs cannot invoke authored operations. The open workspace retains trusted read-only projections. Reconcile unknown results under the original call or operation_id. Use unified work features for dispatch, acceptance, decisions, and schedules. Local extensions do not constitute hostile-code isolation.

The /api/device/work/source-pipelines/configuration endpoint uses read/save/receipt by exact team reference. Existing validation of definition digests, values, bindings, revisions, and receipts applies.

### Team work, reports, and dispatch

A team’s own chat has native runteams_pipeline_workspace and runteams_propose_pipeline_work. Identity comes from the saved workspace session. Arguments do not select another team, employee, account, or workspace. These tools are available without a program. Positions still use runteams_pipeline_work without team administration permissions.

| Tool | Behavior |
| --- | --- |
| runteams_pipeline_workspace | list, read, read_report, contract, and receipt read the original ledger, position attempts, and frozen reports without running authored programs or dispatching. |
| runteams_propose_pipeline_work | After native authorization, uses original chat submission and the same source_pipeline_work.create admission. |

list includes the applied graph, totals, counts by state, result summary and position, blockers, waiting or unknown states, recent operation IDs, items, and next_cursor. Read all relevant pages before claiming coverage. Each page has up to 100 items and roughly 256 KiB of cards. Initial conversation context uses the same projection with 20 items. Reading does not start or resume work.

read takes workflow_id and returns attempts and formal report references. read_report needs workflow_id, report_id, and revision. It verifies the artifact and digest frozen at submission. Later edits, drafts, unrelated work, employee workspaces, and edit permissions are outside this read. Report missing or deleted originals without substituting a later version.

Use {operation_id, title, payload, start_column_key?} with runteams.task-input/v2. Read contract, choose an actual start position, and supply only declared user parameters and authorized materials. Do not fill output, impersonate a position, or approve a human gate. Drafts do not change the applied contract. Pausing rejects new admission. Check again after a version change. Recover submitted work through the original operation.

Use title for the work itself. When a task belongs to a named project, pass that name in payload.context.project_name.

If the contract includes intake_guidance, use {operation_id, cards, start_column_key?}, even for one card. Cards contain title, objective, parameters, and write_keys, plus optional project_name and authorized inputs and asset_bindings where relevant. Write keys use project-relative-path::full-resource-key and are unique within the batch. Position context.intake_write_keys shows its owned keys. The batch is admitted atomically and the original receipt returns works.

Use the composer and local_references.bind_task for actual selected attachments and authorization checks. The input contract returns assets. Do not infer access from a path or grant ID. A workspace program cannot borrow user chat attachments. Business records use authorized collections and declared inputs rather than copied data or expanded position permissions.

Use MCP Apps app.callServerTool for these host tools:

```js
const facts = await app.callServerTool({
  name: 'runteams_pipeline_workspace', arguments: { operation: 'list', limit: 20 }
});
const receipt = await app.callServerTool({
  name: 'runteams_propose_pipeline_work',
  arguments: { operation_id: crypto.randomUUID(), title: 'Process the selected inputs', payload }
});
```

Create an operation_id from one real user action and persist it. Recover with receipt after reload or interruption, using the same ID. Trusted host reads are not forwarded to author tools. Dispatch requires native RunTeams confirmation and cannot be impersonated with accepted or confirm. A rejection or cancellation during pause is not admitted. Return the original work receipt after confirmation without legacy proposal cards, synthetic chat, or extra model turns. Handoffs, rework, recovery, and decisions keep their existing owners.

Author tools cannot use these reserved host names. configuration/read and data/call do not grant dispatch or decisions. Native scope, document generation, exact versions, and enablement still apply. A paused open workspace retains trusted reads while author operations remain unavailable. /api/chat/<id>/pipeline-work is read-only: GET lists and POST accepts read operations. Origin and current local scope are verified, and an iframe cannot call it directly. Wake the original executor after admission. A display or wake failure does not undo admission or require dispatch again.

### Release, acquire, and update

Build and sign complete source with team programs, UI, assets, locked dependencies, and frozen employee associations. Program edits create a new release. Unchanged employees can reuse existing immutable releases. Later edits cannot replace a prior release. Builds, publication, and download do not run author code or include the user’s data, configuration, credentials, or conversation.

Acquire the exact signed version selected in the market and verify all provenance, dependencies, and attachments. Rental grants use of published features and configuration, without authoring or republication. Download changes the pending selection. To apply, pause, verify stop, update all positions and unfinished work atomically, and start. Freeze team configuration with that version. On missing configuration, corrupt data, or incompatible positions, keep the old paused state. Preserve original artifacts and unknown operations without replay.

Starting unpauses the explicitly enabled current program. It does not invoke a tool, start a model turn, or enable a new release. Recheck a retained workspace page’s current binding. Closing, disabling, or switching versions does not run the program. Enable a new program through the existing local work panel. Keep position handoffs, approval, and independent employee defaults in their original workflows.

### Employee programs and interface

source/ is the editable tree. Put MCPB 0.3 manifest.json, runnable Node server.cjs, and optional ui/ under skills/<skill>/mcp/. vendor/ contains exact official MCP and Apps libraries and UI Kit. Update locked versions and full bytes together. Generated mcp/employee.mcpb stays outside editable source.

The initial runtime uses JavaScript. Check and build use pinned Node syntax checks, static closure verification, and deterministic packaging without running author code. Dynamic behaviors are not proved by static analysis. Supply runnable JS, CJS, or MJS. Build does not run npm or pip install scripts or automatically compile TypeScript, other languages, or native modules. Programs and UI are optional for skill-only employees.

Use the SDK Python environment and requirements.txt:

```sh
python runteams.py doctor
python runteams.py check
python runteams.py build
python runteams.py test --trust-local-code
python runteams.py preview
python runteams.py pack --output dist/employee-source.zip
python runteams.py inspect dist/employee-source.zip
python runteams.py init ../another-employee --key another-employee --name "New Employee"
python runteams.py open /absolute/employee-source.zip ../continued-employee
```

Tests and previews execute author code as the local user with file and network access. Use --trust-local-code only for trusted inputs. Explicit browser enablement starts the preview. Checking, build, packaging, and import do not grant runtime authority. Preview data is development data, not formal work history. Backup and machine migration need their own verification.

Supply nonempty runteams.mcp-dev-tests/1 cases against actual structuredContent. Exported projects do not inherit sample assertions. Reconcile unknown operations without using a new key, and distinguish local output from platform receipts. After source changes, run relevant check, build, and self-tests. Review visible UI in a real preview with affected interactions and screenshots. Reuse the UI Kit, runtime, skills, plugins, and MCP capabilities. Do not add raw model APIs or change global agent configuration. Existing host mechanisms own admission, locks, receipts, retry, and recovery.

In ordinary chat, import a complete folder through its current attachment ID. The agent and editor share a revision and use the same build and test contract. Use the product release workflow to verify permissions, the exact version, trusted signing, and the original receipt. Local checks do not publish, deploy, install, or establish external business success.

Maintainers can build the MCP developer kit with runteams_core/devtools/export_creator_devkit.py --profile mcp, verified --runtime-root and --libraries, and pinned --esbuild. prepare_creator_builder.sdk_archive with profile='mcp' emits the standalone ZIP and digest. Do not include model credentials, upstream tokens, or a temporary product download route.

Trusted release builders use runteams.creator-release-builder/3. runtime has absolute root and manifest_sha256. esbuild has absolute path and sha256. Add signing_key_file and the existing trusted_keys. Keep trusted paths and secrets outside source, client, and SDK archives. Prepare production keys, resources, managed workers, deployment, and release through their own authorized workflow.

## Workspace backgrounds

Optional top-level workspace_background in runteams.employee-source/3 or runteams.pipeline-source/3 takes a source-relative path such as assets/lake.webp. Bundle a static PNG, JPEG, or WebP of at most 5 MB and 4096 pixels per side. Employees use it in their conversation. Teams use it on board and conversation. Omit the setting for the default. In an editable employee chat, an uploaded image can become the background through source changes saved at the end of the turn. Portable artifacts freeze the bytes and digest. The host handles positioning, contrast, and theme behavior.

## Employee names and avatars

Use the employee source entry from project.json. Edit name and avatar while keeping key, references, historical records, and internal state intact. In a multi-employee project, use the bound entry, not a guessed name match. Save the image and JSON together and retain concurrent edits on conflict.

avatar may be a bundled root-relative path such as assets/avatar.webp. Supported formats are static PNG, JPEG, WebP, and SVG without script or external references, with a 512 KB and 4096-pixel-per-side limit. Build, export, import, and backup preserve the exact image and digest. preset:colleague:colleague-001 is the default. The picker features 14 portraits and the catalog retains 60, including existing selections. Saved selections become bundled images.

Prefer a current uploaded or existing project picture, or generate one only with available capability. Preserve the existing avatar if no image is available or generation fails. Source changes do not replace an active frozen version or reload its work panel. Release, update, and execution follow their existing workflows.

### Employee MCP Apps view

The work panel opens bundled Apps exposed through _meta.ui.resourceUri under existing package validation, enablement, and tool authorization. Adapt to containerDimensions and use the standard ui/request-display-mode for full-screen and embedded modes. Save business data through the employee SDK.
