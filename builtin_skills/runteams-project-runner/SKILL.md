---
name: runteams-project-runner
description: Run a project in isolation, test and start a copy, exercise the actual product through local interfaces and a separate browser, retain evidence, and verify cleanup.
metadata:
  display_name: 项目运行与试用
---

# Run and exercise a project

Use the authorized copy in work-order assets, for example .runteams/assets/<project>, or the project in the task workspace. Isolate the tested project’s data and process. Keep native agent capabilities available, stop only processes created for the task, and retain evidence. Existing official CLI Skills, plugins, MCP servers, and browser tools remain usable. The preparation and browser tools here provide an isolated environment and an evidence workflow.

## 0. Prepare before running checks

Read project rules. Prepare an isolated copy and dependencies, run pip check where relevant, start the instance, and verify readiness. For browser work, confirm a usable browser before runtime-dependent checks. Reuse an available native browser. Partial checks before readiness do not establish completion.

On preparation failure, read complete evidence/runtime-preparation/ logs, fix recoverable problems, and retry safely. If still blocked, clean up and report which prerequisites are unavailable. Do not proceed with steps requiring the instance.

get_task.run gives the current run ID and attempt. Operation checkpoint results include execution/evaluation. Use the same invocation_id when reconciling the same operation. A new installation after confirmed failure or after .scratch cleanup is a new preparation, with a new invocation_id such as prepare-project-run-<run.id>. Reconcile in_doubt without replaying.

## 1. Create the isolated environment

Run isolated-env through run_capability. For a dedicated data-directory variable, add --var NAME, for example --var RUNTEAMS_DATA. Source the environment before every project command:

```sh
. .scratch/env.sh && <project-command>
```

Use this environment only for the project and its test subprocesses. Leave the agent CLI configuration, account, and native skills intact. Project HOME, temp, config, and data live under .scratch/. Use the application-managed package download cache only for reusable downloads. Use assigned RUNNER_PORT_1 and RUNNER_PORT_2.

For RunTeams itself, add --runtime runteams. It isolates the primary database, core data, workspaces, and credential files and overrides inherited paths. Setting RUNTEAMS_DATA alone is insufficient. Do not connect to the main instance. Documents use the frontend editor and file storage and do not require a separate engine.

## 2. Find and run project commands

- Find test and launch commands in README, AGENTS.md, CONTRIBUTING, package.json, pyproject.toml, Makefile, or the work order. Follow work-order commands when provided.
- Set command timeouts. Rerun failed tests at most twice and distinguish intermittent from deterministic failure.
- Keep the authorized original read-only. Run a copy at .scratch/project/, with dependencies, generated files, and test data in isolation.
- For Python with requirements.txt, use prepare-runtime project --project .scratch/project, then the returned .scratch/project-venv/bin/python. The tool creates a task venv and installs declared dependencies. Its default is Python 3.10 or later. Use --python to select a compatible interpreter.
- For Node and other projects, follow the lockfile or README in the copy. Do not guess dependencies or change versions to conceal failures.
- Verify dependency consistency after installation. Use the returned interpreter for all project tests and launch commands. Do not fall back to system Python to hide preparation failures.
- Reuse managed download and browser binary caches without sharing task venvs, data, config, profiles, or sessions. A cached download does not establish readiness. Reuse and verify the product’s pinned tool installation, not user-global tooling.
- Missing interpreters, libraries, network, or installation timeouts are preparation blockers. Retain phased logs and installed versions in evidence/runtime-preparation/, including output from timed-out commands. Package sources may require network access. Project dependency installation is capped at 280 seconds. Initial browser preparation may take up to the tool’s 900-second limit. Record preparation time separately.

## 3. Launch and use the product

- Launch the copy with isolated data variables and assigned ports. Verify that the available native session can start, read, and stop the process. In Codex, a supported exec_command with tty=true can return a session_id. Read it through write_stdin and send Ctrl-C to the same session when stopping. Keep reading until exit. A session ID is not a PID.
- Keep a foreground command in the foreground, for example `. .scratch/env.sh && exec <launch-command>`. Record session or task ID, command, working directory, ports, and logs in evidence/instance-session.json. Check the running process and bound preparation and test durations separately.
- For managed background work, record its task or session ID, PID, logs, and ports. Verify identity before stopping only that process and its children.
- Establish a reliable stop and cleanup method before launch. If a native session fails, explore available native process management. Report a preparation blocker if cleanup cannot be assured. Retain evidence of lost sessions or failed stops and attempt recovery without starting a second instance to conceal leftovers.
- Use http-probe for readiness. Exercise the documented user path through pages, requests, forms, and results. Save actual request and response evidence with http-probe --out evidence/<step>.json. Check that pages load and show expected content. Point local probes only to the isolated instance, never the user’s existing instance, real database, or external services.

### Official browser tools

Use Microsoft’s [Playwright CLI and Skills](https://github.com/microsoft/playwright-cli) for browser actions. RunTeams provides isolated preparation and evidence conventions. Run official commands for input, screenshots, snapshots, requests, recordings, and traces.

1. Prefer a usable native browser with a fresh task session and verified opening and closing. For the packaged path, run prepare-runtime browser. It installs or reuses a verified official CLI and creates .scratch/browser-runtime for the task, using copy-on-write on macOS where possible. Prefer a fresh headless Chrome session, or managed Chromium when Chrome is absent. Verify blank-page launch and exit. Initial installation includes install --skills=agents. For an explicit upgrade, use prepare-runtime browser --upgrade in a fresh preparation task and preserve the last usable version on failure. Read the adopted tool’s instructions.
2. Call runteams-project-runner/browser-cli through run_capability with unchanged official arguments, for example `["-s=first","open"]` or `["-s=first","goto","http://127.0.0.1:<assigned-port>/"]`. Check --help. The adapter applies the task’s configuration for open and saves calls and raw results in evidence/browser/cli-calls/. Native browsers and direct official CLI tools can record equivalent evidence. Use official interaction and tracing syntax. The packaged configuration restricts access to assigned ports without restricting unrelated native capabilities.
3. Choose targets from actual snapshots and interact through the adopted browser. Do not use the user’s browser, credentials, or running instance. Reproduce UI behavior in the actual interface; API and WebMCP results do not establish visual interactions.
4. Start trace or recording from the fresh blank page. Save screenshots, snapshots, console, requests, and reproduction scripts in evidence/. Auto-generated files go in evidence/browser. Use explicit evidence/... paths for named artifacts.
5. Reproduce suspected defects from a new session and save both outcomes, expected source, actual UI, and source versions. Record a repeatable Playwright script or complete commands. A transient element ref is not a stable selector. For exact whitespace, inspect actual DOM strings without normalization.
6. Diagnose command, locator, network, and dependency failures before calling them product defects. Independently reproduce actual failed assertions against the requirements. Disclose UI checks that could not be run.
7. Register screenshots, traces, reproduction, evidence/browser/runtime.json, and package-lock.json using publish_artifact. Use existing issue tools for findings and include the conclusion in the task result. Create a document when the user needs independent reading or sharing. A workspace path alone is not a delivered artifact. Keep one browser version within the same task and treat failed upgrades as unverified scope.

A desktop Browser or Computer Use integration does not imply the same capability in the CLI. Follow the actual native entry point for desktop work and disclose unavailable checks.

## 4. Verify cleanup and submit

1. Close and verify the native browser session. For the packaged browser, call browser-cli with ["close-all"] in its isolated profile. Preserve a session list and cleanup evidence. If closing fails, report it and avoid machine-wide kill commands.
2. Stop each recorded instance through the same session or task manager. Confirm child processes exited and assigned or app-selected ports were released.
3. Remove .scratch/ only after exit. Restore deletion permissions only within the isolated copy when required. Do not alter permissions on originals or outside the workspace.
4. Finish the report, evidence, documents, registrations, and step advances. Prepare complete, then run cleanup-verify. It fails if the isolated directory remains, a process references it, or a port is occupied. After a successful final verification, call complete directly. Do not write another workspace file or register a copy of the receipt. Rerun cleanup-verify after any subsequent workspace changes. An earlier cleanup check cannot replace the final one. If cleanup remains blocked, call report_blocked and identify what remains.

Keep evidence/ and the outputs declared by the skill.

## Upstream browser method

Read upstream/webapp-testing/SKILL.md before browser testing. Use its examples and scripts/with_server.py when useful, respecting paths relative to the upstream directory. Provenance and licenses are in upstream-sources.json. The upstream text and scripts are preserved.

Observe pages before choosing selectors, exercise real user paths, and retain screenshots and logs. Reuse an available native browser or official Playwright CLI. Python Playwright is another option, with task-local dependencies when needed. Missing dependencies are preparation blockers. Wait for the actual UI state or request you need, even if a polling page never reaches networkidle. Use with_server.py only on the task’s isolated instance and follow existing port, data, session, and cleanup requirements. Report issues through existing issue workflows. Startup and screenshots alone do not establish behavior.

## Declared work and examples

See [runteams.json](runteams.json) and [work examples](references/work-examples.json). Record actual execution and readback separately from structural checks, health checks, and simulation.

After running and cleaning up, record scenarios, observations, evidence references, coverage limits, and cleanup in evidence/run-report.json following work.output_schema. A file or exit code alone is insufficient.
