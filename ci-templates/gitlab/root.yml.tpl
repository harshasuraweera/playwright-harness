# qeh:generated ci provider=gitlab app=workspace hash={{hash}}
# Pipeline schedules: create one with QEH_SCHEDULE=nightly (daily) and one with QEH_SCHEDULE=audit (weekly).
stages: [test, report, audit]

include:
{{#each includes}}
  - local: {{path}}
{{/each}}
