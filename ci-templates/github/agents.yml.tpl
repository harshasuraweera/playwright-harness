# qeh:generated ci provider=github app={{app}} hash={{hash}}
# Agent jobs (FR-CI-09): separate from test jobs, opt-in with the repository variable QEH_AGENT_JOBS=true,
# an API key secret with a spend cap set in the Anthropic console, and permission only to open pull requests and issues.
name: qeh {{app}} agents

on:
  workflow_run:
    workflows: ['qeh {{app}} tests']
    types: [completed]

permissions:
  contents: write
  pull-requests: write
  issues: write
  actions: read

defaults:
  run:
    working-directory: {{wd}}

jobs:
  triage:
    if: ${{ vars.QEH_AGENT_JOBS == 'true' && github.event.workflow_run.conclusion == 'failure' }}
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
{{harnessBuildGithub}}
      - uses: actions/download-artifact@v4
        with:
          name: qeh-{{app}}-report
          path: {{prefix}}apps/{{app}}/results/{{env}}
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ github.token }}
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          prompt: |
            /qe-triage {{app}}
            Classify the failures of the latest run, draft defect reports, and open a heal pull request only for
            test defects within the healing rules. Never push to {{branch}}, never weaken an assertion, never file
            issues without the qe-triager's evidence.
          claude_args: --max-turns 40
