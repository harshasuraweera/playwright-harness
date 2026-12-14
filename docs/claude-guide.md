# Using the harness with Claude

<!-- nav -->
[README](../README.md) · [User guide](user-guide.md) · **Using with Claude** · [Command reference](commands.md) · [Requirements](requirements-specification.md) · [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
<!-- /nav -->

Claude is the intelligence of the harness. You describe what you want in plain language; Claude picks the right `qeh` commands, runs them, reads their results and does the work that needs judgement. What it produces is deterministic: Playwright tests, canonical case files and configuration that run in CI without any AI. This guide covers setup, how to talk to it, and where you stay in control.

<!-- toc -->
## Contents

- [How the pieces fit](#how-the-pieces-fit)
- [Setup in Claude Code (recommended)](#setup-in-claude-code-recommended)
- [Setup in Claude Desktop](#setup-in-claude-desktop)
- [Talking to it](#talking-to-it)
- [Where you stay in control](#where-you-stay-in-control)
- [What runs in CI](#what-runs-in-ci)
- [Troubleshooting](#troubleshooting)
<!-- /toc -->

## How the pieces fit

| Layer | What it is | Who drives it |
| --- | --- | --- |
| Claude | Understands your request, plans the steps, writes step code and page objects, reviews, triages, heals | You, in plain language |
| `qeh` commands | Deterministic primitives: discover, plan, render, run, audit, gates, triage, guard | Claude, through MCP tools or the shell |
| Playwright tests | The output: plain Playwright Test code and Gherkin features | CI, with no AI |

Claude reaches the harness in two ways. The `qeh` MCP server exposes every command as a tool (`qeh_run`, `qeh_discover`, `qeh_plan`, `qeh_cases_list` and so on, plus `kb_search`, `kb_status` and `gate_compile`), generated from the CLI so the options always match. In Claude Code, Claude can also run `npx qeh <command> --json` in the shell. The workspace `CLAUDE.md` teaches Claude which command fits which request and how to handle results that need you.

## Setup in Claude Code (recommended)

Claude Code gives the full experience: MCP tools, shell, file editing, the qe-* agents and the `/qe-*` slash commands.

1. Create a workspace (see the README Quick start), for example `npx --yes --package @harshasuraweera/playwright-harness qeh init --app shop --url https://staging.shop.example/`.
2. Open the workspace folder in Claude Code (`claude` in a terminal in that folder, or the VS Code or JetBrains extension).
3. Approve the project MCP servers when asked. `.mcp.json` in the workspace registers `qeh` and `playwright`. Check with `/mcp`: `qeh` should be connected.
4. Ask: "Check that the workspace is set up." Claude runs `doctor` and reports.

Claude reads `CLAUDE.md` at the start of every session, so no prompt engineering is needed.

## Setup in Claude Desktop

Claude Desktop can use the same MCP tools for running and inspecting things (doctor, discover, plan, run, triage, results, audit). It has no shell or file editing, so writing step code, healing and the `/qe-*` commands remain Claude Code features.

Edit `claude_desktop_config.json` (Windows: `%APPDATA%\Claude\claude_desktop_config.json`; macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`) and add, with your own absolute paths:

```json
{
  "mcpServers": {
    "qeh": {
      "command": "node",
      "args": [
        "C:/work/my-qe/node_modules/@harshasuraweera/playwright-harness/dist/cli.js",
        "mcp",
        "--workspace",
        "C:/work/my-qe"
      ]
    }
  }
}
```

Restart Claude Desktop. The `qeh` tools appear in the tools menu. Desktop does not load `CLAUDE.md`, so start a conversation with "Use the qeh tools for the workspace at C:/work/my-qe" or put that in a Project's instructions.

## Talking to it

You do not need command names. Some examples, and what Claude does with them:

| You say | Claude does |
| --- | --- |
| "Is everything set up?" | `doctor`, then explains any failing check and how to fix it |
| "Learn how the instructor app works as a customer" | `discover --app ... --role customer`, then summarises pages, APIs, permissions and rule hypotheses from `model/` |
| "What business rules did you find? Which look like bugs?" | `rules list`, reads the evidence, explains each hypothesis; you decide which to approve |
| "Make a test plan, focus on checkout" | `plan`, then walks you through `specs/coverage-plan.md` by risk |
| "Write the tests for the approved rules" | `plan --draft-cases`, `render`, writes the step library and page objects, `gate all`, hands the result to review |
| "Import my TestRail export" | `import` dry run, shows the proposed mapping, applies only after you approve it |
| "Run the smoke tests on staging" | `run --profile smoke --env staging`, then summarises pass, fail and flaky tests |
| "Why did the nightly run fail?" | `triage`, groups failures by root cause, shows evidence, drafts defects |
| "Fix the checkout test" | `heal bundle`, repairs within the healing rules (no weakened assertions), `heal check`, then asks before `heal pr` |
| "Do an accessibility and security check" | `audit --scopes accessibility security`, explains the findings |
| "Set up GitHub Actions" | `ci generate`, `ci validate`, and explains the pipeline |
| "Don't use XPath on the checkout page, remember that" | `lessons add`, and confirms the lesson ID |

Slash commands are shortcuts for whole workflows: `/qe-init`, `/qe-import`, `/qe-discover`, `/qe-plan`, `/qe-generate`, `/qe-run`, `/qe-audit`, `/qe-triage`, `/qe-heal`, and `/qe-learn` to record your last correction.

Corrections you give are kept as lessons in `lessons.md`. Claude sees them at the start of every session and each qe-* agent reads the ones scoped to it, so you do not repeat yourself. Claude cannot change its own agents, skills, `CLAUDE.md` or `lessons.md` directly; hooks block that, and it proposes such changes to you instead. Review lessons with `npx qeh lessons list` and edit `lessons.md` by hand to change or remove one.

## Where you stay in control

The harness stops and asks whenever it lacks data or reaches a decision that belongs to a person. A command returns BLOCKED with a list of needs and changes nothing until they are resolved. Claude relays each need to you:

- Missing credentials: Claude asks you to add them to `.env` yourself, or to run the command in your terminal (in Claude Code type `! npx qeh <command>`) where it prompts without echoing. Claude never asks you to paste a secret into the chat and never reads `.env`.
- Missing input, such as an OpenAPI path: Claude asks and passes your answer.
- Approvals, such as running against production, drafting cases from an unapproved plan, or pushing a heal: Claude shows you the exact question and the risk, and continues only after you say yes to that item. Every approval is recorded in `.qeh/approvals.log` with time, user and channel.

Business rules, test plans, import mappings, heals and baselines are proposed by Claude and approved by people. The agent that generates a test never approves it.

Some steps need you at a browser: signing in for SSO or push/SMS MFA (`npx qeh auth login --app <app> --role <role>`). Claude asks you to run it, then continues with the saved session.

## What runs in CI

CI runs the deterministic commands only: `doctor`, `kb status`, `render --check`, `run`, `audit`, `triage`, `results`. No AI is involved in deciding pass or fail. Optionally, an agent job (`agents.yml`, off unless the repository variable `QEH_AGENT_JOBS=true` and an `ANTHROPIC_API_KEY` secret are set) lets Claude triage or heal after a failed run; it can only open pull requests and issues for review.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `/mcp` shows `qeh` failed | Run `npx qeh doctor` in the workspace; make sure `npm install` completed and `node_modules/@harshasuraweera/playwright-harness/dist/cli.js` exists |
| Claude runs `qeh` and gets "not recognized" | It should use `npx qeh` or the MCP tools; remind it, or update `CLAUDE.md` with `npx qeh upgrade` |
| A tool call seems to hang | `discover`, `run` and `audit` take minutes; progress is visible when you run them in a terminal |
| Claude wants to approve something itself | It must not; say no. Approvals are only valid from you |
| New commands are missing from the tools | Restart the MCP server (`/mcp` in Claude Code, or restart Claude Desktop) after upgrading the harness |
