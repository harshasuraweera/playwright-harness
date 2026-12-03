# qeh:generated ci provider=github app={{app}} hash={{hash}}
# Regenerate with "npx qeh ci generate --provider github". Test logic lives in qeh, not here (FR-CI-01).
name: qeh {{app}} tests

on:
  pull_request:
  push:
    branches: [{{branch}}]
  schedule:
    - cron: '0 2 * * *' # nightly: full suite on every browser
  workflow_dispatch:
    inputs:
      profile:
        description: qeh profile (smoke, pr, regression, nightly)
        default: regression
        type: string

# One run per environment at a time (FR-CI-10).
concurrency:
  group: qeh-{{app}}-{{env}}-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

defaults:
  run:
    working-directory: {{wd}}

jobs:
  test:
    name: test (shard ${{ matrix.shard }}/{{shards}})
    runs-on: ubuntu-latest
    timeout-minutes: 60
    # Browsers come from the official image matching the installed Playwright (FR-CI-03).
    container:
      image: {{image}}
      options: --ipc=host
    environment: {{env}}
    strategy:
      fail-fast: false
      matrix:
        shard: {{shardList}}
    env:
      CI: 'true'
      HOME: /root
      QEH_PROFILE: ${{ inputs.profile || (github.event_name == 'pull_request' && 'pr') || (github.event_name == 'schedule' && 'nightly') || 'regression' }}
      # Pull requests also run the cases their changes affect (FR-EXE-06).
      QEH_IMPACT: ${{ github.event_name == 'pull_request' && format('--impact origin/{0}', github.base_ref) || '' }}
      # Secrets come from the repository or environment secret store; GitHub withholds them from fork pull requests.
{{secretsEnv}}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # impact selection compares with the base branch
      - run: git config --global --add safe.directory "$GITHUB_WORKSPACE"
{{harnessBuildGithub}}
      - run: npm ci
      - run: npx qeh doctor
      - name: Run tests
        run: npx qeh run --app {{app}} --profile "$QEH_PROFILE" $QEH_IMPACT --shard ${{ matrix.shard }}/{{shards}}
      - name: Upload blob report
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: qeh-{{app}}-blob-${{ matrix.shard }}
          path: {{prefix}}apps/{{app}}/results/{{env}}/*/functional/blob/*.zip
          retention-days: {{retentionDays}}

  report:
    name: merge reports
    if: ${{ !cancelled() }}
    needs: test
    runs-on: ubuntu-latest
    container:
      image: {{image}}
    permissions:
      contents: read
      checks: write
    env:
      CI: 'true'
      HOME: /root
    steps:
      - uses: actions/checkout@v4
      # The container runs as root while the checkout belongs to the runner user; the test reporter needs git.
      - run: git config --global --add safe.directory "$GITHUB_WORKSPACE"
{{harnessBuildGithub}}
      - run: npm ci
      - uses: actions/download-artifact@v4
        with:
          pattern: qeh-{{app}}-blob-*
          path: {{prefix}}all-blobs
          merge-multiple: true
      # The merged verdict applies the policy in app.config.ts (FR-CI-08); this step fails the build.
      - name: Merge shards
        run: npx qeh results merge --app {{app}} --from all-blobs
      - name: Job summary
        if: ${{ !cancelled() }}
        run: cat apps/{{app}}/results/{{env}}/*/functional/summary.md >> "$GITHUB_STEP_SUMMARY"
      - name: Triage failures
        if: ${{ failure() }}
        run: npx qeh triage --app {{app}} && cat apps/{{app}}/results/{{env}}/*/triage.md >> "$GITHUB_STEP_SUMMARY"
      - name: Test report
        if: ${{ !cancelled() }}
        uses: dorny/test-reporter@v1
        with:
          name: qeh {{app}} tests
          path: {{prefix}}apps/{{app}}/results/{{env}}/*/functional/junit.xml
          reporter: java-junit
      - name: Upload HTML report
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: qeh-{{app}}-report
          path: |
            {{prefix}}apps/{{app}}/results/{{env}}/*/functional/report
            {{prefix}}apps/{{app}}/results/{{env}}/*/functional/junit.xml
            {{prefix}}apps/{{app}}/results/{{env}}/*/functional/summary.*
            {{prefix}}apps/{{app}}/results/{{env}}/*/triage.*
            {{prefix}}.qeh/logs/
          retention-days: {{retentionDays}}
