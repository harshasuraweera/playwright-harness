# qeh:generated ci provider=github app=workspace hash={{hash}}
# Weekly knowledge-base refresh as a pull request, and a canary against the newest Playwright (FR-KB-06, FR-KB-12).
name: qeh knowledge base

on:
  schedule:
    - cron: '0 4 * * 1'
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write
  issues: write

defaults:
  run:
    working-directory: {{wd}}

jobs:
  refresh:
    runs-on: ubuntu-latest
    container:
      image: {{image}}
    env:
      HOME: /root
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@v4
{{harnessBuildGithub}}
      - run: git config --global --add safe.directory "$GITHUB_WORKSPACE" && git config --global user.name "qeh-bot" && git config --global user.email "qeh-bot@users.noreply.github.com"
      - run: npm ci
      - name: Refresh and open a pull request
        run: npx qeh kb refresh --pr

  canary:
    runs-on: ubuntu-latest
    env:
      HOME: /root
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
{{harnessBuildGithub}}
      - run: npm ci
      - run: npm install --no-save @playwright/test@latest && npx playwright install --with-deps chromium
      - name: Verified patterns on the newest Playwright
        id: verify
        run: npx qeh kb verify
      - name: Report failing patterns
        if: ${{ failure() && steps.verify.conclusion == 'failure' }}
        run: |
          gh issue create --title "qeh canary: patterns fail on the newest Playwright" \
            --body "The weekly canary run failed; see ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }} before upgrading." \
            --label qeh
