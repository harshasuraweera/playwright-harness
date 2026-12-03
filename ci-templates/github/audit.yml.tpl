# qeh:generated ci provider=github app={{app}} hash={{hash}}
# Weekly performance, accessibility and baseline security audit (FR-CI-04). Read-only against {{env}}.
name: qeh {{app}} audit

on:
  schedule:
    - cron: '0 3 * * 1'
  workflow_dispatch:

concurrency:
  group: qeh-{{app}}-{{env}}-audit
  cancel-in-progress: false

permissions:
  contents: read

defaults:
  run:
    working-directory: {{wd}}

jobs:
  audit:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    container:
      image: {{image}}
      options: --ipc=host
    environment: {{env}}
    env:
      CI: 'true'
      HOME: /root
{{secretsEnv}}
    steps:
      - uses: actions/checkout@v4
{{harnessBuildGithub}}
      - run: npm ci
      - name: Audit
        run: npx qeh audit --app {{app}}
      - name: Job summary
        if: ${{ !cancelled() }}
        run: cat apps/{{app}}/results/{{env}}/*/summary.md >> "$GITHUB_STEP_SUMMARY"
      - uses: actions/upload-artifact@v4
        if: ${{ !cancelled() }}
        with:
          name: qeh-{{app}}-audit
          path: {{prefix}}apps/{{app}}/results/{{env}}/
          retention-days: {{retentionDays}}
