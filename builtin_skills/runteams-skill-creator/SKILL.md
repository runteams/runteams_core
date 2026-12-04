---
name: runteams-skill-creator
description: Turn the user’s method into a reusable skill, test representative cases, and improve the method and trigger conditions. Distinguish structural checks from observed effectiveness.
metadata:
  display_name: 技能创建与评估
---

# Create and evaluate skills

Read `upstream/skill-creator/SKILL.md` and relevant evaluation, scoring, and resource instructions. The original Anthropic materials and licenses are preserved. See upstream-sources.json for their pinned source.

Identify the desired deliverable, applicable inputs, and excluded scenarios. Proceed when enough is known. Create a complete SKILL.md with useful scripts and references, linked by package-relative paths.

Check at least a normal case, an edge case, and a failure or inapplicable case. For complex skills, use equivalent conditions to compare with the old or no-skill baseline. Keep inputs, actual artifacts, findings, and changes. Valid structure, a successful script exit, or self-report alone does not prove effectiveness. State when the comparison does not support a conclusion.

## RunTeams integration

- A skill belongs to an employee asset. Edit the same tree through authoring chat or the settings editor and validate, save, and publish through the asset workflow. Match directory name to YAML name and use metadata.display_name for its display label. Register a skill directory produced by a task as a resource and claim saving or publication only from receipts.
- If the skill actually requires FFmpeg utilities, declare them in SKILL.md frontmatter metadata. `runteams-environment: ffmpeg ffprobe` means both are used. Declare only the needed supported tools. Employee overview reads its declarations, and teams aggregate them by positions.
- For dispatchable work, use the [extension contract](references/product-extension-contract.json) to define a stable work declaration in runteams.package-extension/v3. Derive objectives, inputs, deliverables, and acceptance from the actual method and examples. Keep methods in SKILL.md with separate scripts and references. Ordinary skills can lack work. Remove capabilities, network_access, and default_mount, and omit account identities, original paths, and runtime credentials.
- Set work.requires_upstream to true when a prior position must supply a deliverable. Do not require it when users can provide materials or required fields directly.
- Constrain business inputs directly in work.input_schema, for example `{"text":"A😀"}`. Keep work-order envelopes, including schema, objective, context, parameters, inputs, module_bindings, and asset_bindings, outside it. work.output_schema constrains the actual result, for example `{"count":2}`, without complete.output or a receipt wrapper.
- Keep representative inputs, script arguments, and declared business parameters aligned. Read back artifacts and check output_schema. Test ordinary, missing, and wrong-type inputs. Validate employee selection, publication, and real dispatch through the product.
- Choose 2–3 independently useful employee starter questions across visible skills. Use short recognizable titles and requests that state the outcome without assuming materials, language direction, or status. See SDK authoring examples. Clickable show_in_overview entries belong in work.examples. Keep the original title and prompt and put the equivalent complete version under translations.en or translations.zh-CN. Choose a contract icon, such as search or edit, or omit it for spark. No declaration or an empty examples array means zero examples. Do not infer examples from prose, resources, or trial_input. Examples grant no permissions.
- Record exact module_id, interface_version, operations, and optional only for used product interfaces. File work, native plugins, MCP, and networking are not module dependencies. Standalone skills remain dependency-free.
- Use the current official agent runtime. Upstream run_eval.py, run_loop.py, and improve_description.py are for Claude CLI trigger evaluation. Use them only on an available Claude channel for a relevant evaluation. Do not launch another channel, install a CLI, or use a raw model API solely for these scripts.
- Reuse model-free formatting, packaging, and aggregation scripts with task-local dependencies. Skills do not define a whitelist of native capabilities.
- Use RunTeams chat, resources, and actual outcomes for feedback. Provide an HTML evaluation file as a viewable artifact when needed.

Describe what the skill does, what was verified, and remaining limits. Keep comparison records with the resources.

## Declared work and examples

See [runteams.json](runteams.json) and [work examples](references/work-examples.json). Record actual execution and readback separately from structural checks, health checks, and simulation.
