<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/ui/brand/wordmark-reverse.svg">
    <img src="web/ui/brand/wordmark-primary.svg" width="240" alt="RunTeams">
  </picture>
</h1>

<h3 align="center">Give your AI agents repeatable work</h3>

<p align="center">
  Connect Codex CLI or Claude Code. Give agents reusable roles, hand work between them,<br>
  and review their results in a workspace on your computer.
</p>

<p align="center">
  <a href="#run-locally"><strong>Run Local from source</strong></a> ·
  <a href="https://runteams.ai/download">Download the Mac beta</a> ·
  <a href="sdk/README.md">Explore the SDK</a>
</p>

This repository contains **RunTeams Local**, the free desktop workspace you can run from source without a RunTeams account. Its source is public. The SDK runtime, view, and UI libraries are open source under Apache 2.0.

## Give repeatable work a home

RunTeams saves the workspace on your computer. Your configured CLI and model provider handle model requests.

### Give an agent a role

An *employee* is a reusable role with its own instructions and skills. In this sample workspace, a Release Notes Editor turns a list of changes into a draft and flags a question for the maintainer.

![RunTeams Local employee conversation in English showing a release-notes request, the draft, and a question for the maintainer](docs/images/employee-release-notes-en.jpg)

### Hand work from one role to the next

A *pipeline* gives repeatable work a sequence of handoffs. In the app, you manage it as an **Agent Team**. The sample Release Brief pipeline assigns research, writing, and review to three employees. Its board shows which tasks are ready to publish. The local library keeps the conversations, documents, and work records behind each result.

![RunTeams Local pipeline board in English with Researcher, Writer, Reviewer, and Ready to publish stages](docs/images/pipeline-release-brief-en.jpg)

## Run locally

Use Python 3.12 and a browser.

```sh
git clone https://github.com/runteams/runteams_core.git
cd runteams_core
python3.12 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/runteams-community --port 8792 --open
```

RunTeams opens at `http://127.0.0.1:8792`. Open the model channels section in Settings and connect your installed Codex CLI or Claude Code.

To try the example, choose **Create Employee** and describe a release notes editor that summarizes confirmed changes and flags open questions. Once the employee is ready, open its conversation and send this sample task.

> Draft release notes for this update. We added keyboard navigation to the pipeline board, improved document search, and fixed duplicate task cards. Group the changes by impact and flag anything that needs human confirmation.

Review the draft for the three supplied changes and any question that needs a decision. Use the same employee with the next release's changelog.

RunTeams stores your library separately from the installation. Use `--data-dir /absolute/path/to/library` to choose a different library. Reinstall the package after editing the source. To build the standalone macOS app for Apple silicon, see the [desktop build guide](docs/releasing.md).

## Choose how to start

| | RunTeams Local | Official desktop app |
| --- | --- | --- |
| Get it | [Build and run from this repository](#run-locally) | [Download the Apple silicon Mac beta](https://runteams.ai/download) |
| Access | Free to run without a RunTeams account | Sign in with a RunTeams account to use the official app and marketplace |
| Work | Create employees and pipelines, and review conversations and results in your local library | Run employees and Agent Teams on your computer, including assets from the marketplace |

## Build with RunTeams

Use the SDK to add tools and interactive work views with MCP Apps, or package an employee or pipeline as a reusable project. The [SDK guide](sdk/README.md) explains the runtime and UI libraries. The [authoring guide](runteams_creator_dev/MCP_AUTHORING.md) covers checking, building, previewing, and packaging a project locally.

- [Architecture](docs/architecture.md) and [core module map](docs/core-domains.md) for navigating the source.
- [Development guide](docs/development.md) and [tool inventory](tooling/commands.json) for running checks and preparing the SDK.
- [Contributing](CONTRIBUTING.md), [security reporting](SECURITY.md), and [changelog](CHANGELOG.md) for working with the project.

See the [build and install checks](https://github.com/runteams/runteams_core/actions/workflows/core.yml) for platform-specific status.

Ask a question or share feedback in [GitHub Discussions](https://github.com/runteams/runteams_core/discussions). Report a reproducible problem in [Issues](https://github.com/runteams/runteams_core/issues/new/choose).

## License

The local product source uses the [RunTeams Source Available License 1.0](LICENSE). You can use and modify it for internal work, including paid client work, and sell independently authored employees, pipelines, skills, or integrations. Commercial redistribution of RunTeams and offering it as a commercial hosted product require separate written permission.

The `sdk/runtime`, `sdk/view`, and `sdk/ui` libraries use Apache-2.0. Third-party components retain their own licenses. See the [licensing guide](docs/legal/LICENSING.md) and [third-party notices](docs/legal/THIRD_PARTY_DOCUMENTS.md).
