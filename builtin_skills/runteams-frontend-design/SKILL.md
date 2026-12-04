---
name: runteams-frontend-design
description: Design and implement a web or app interface from the user’s brand, content, and goals. Verify real interactions, responsive layout, and accessibility. Follow the approved design when available.
metadata:
  display_name: 前端设计与实现
---

# Frontend design and implementation

Read `upstream/frontend-design/SKILL.md`. The original and license are preserved, with source and pinned revision in upstream-sources.json. These are the RunTeams usage instructions.

Choose a design direction for the actual goal, content, and brand and implement a runnable page. Inspect the current UI and design system first. Follow approved designs, theme tokens, and components where applicable. General upstream advice does not override an approved design. For RunTeams itself, follow its design review process, global semantic colors, and official Figma library.

Launch the actual page, operate the main paths, and check desktop and narrow widths, keyboard focus, readability, loading, and failure recovery. Inspect screenshots. Reuse supported native browser or test tools. Use existing project isolation, environment, and issue workflows and record actual outcomes.

If the current channel has no callable browser, use the official Playwright CLI or supported interaction APIs, with dependencies prepared in this task. Verify the test method when a page fails to load, keyboard events are missing, or a test script fails. Retain failures and rerun actual interactions. Clean up only processes and profiles created for this task.

Capture after fonts load and viewport and layout settle. Check for stale paint, repeated fragments, or clipping after changing width. If a screenshot contradicts measured geometry, reopen that viewport and verify the rendered result.

Deliver runnable code and necessary directions, with screenshots and actual checks. Label sample data or mocked services. Implemented controls alone do not establish a live service. Deployment and purchases require separate authorization.

## Declared work and examples

See [runteams.json](runteams.json) for scope and acceptance and [work examples](references/work-examples.json) for representative tasks. Record actual execution and readback separately from structural checks, health checks, and simulation.
