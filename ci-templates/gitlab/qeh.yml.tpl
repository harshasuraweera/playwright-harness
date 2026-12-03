# qeh:generated ci provider=gitlab app={{app}} hash={{hash}}
# Included from .gitlab-ci.yml. Test logic lives in qeh (FR-CI-01). Secrets: masked, protected CI/CD variables
# scoped to the {{env}} environment ({{secretNames}}); GitLab does not expose protected variables to fork pipelines.

.qeh-{{app}}:
  image: {{image}}
  variables:
    CI: 'true'
  before_script:
{{harnessBuildGitlab}}
    - cd {{wd}}
    - npm ci
  environment:
    name: {{env}}
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      variables: { QEH_PROFILE: pr }
    - if: $CI_PIPELINE_SOURCE == "schedule" && $QEH_SCHEDULE == "nightly"
      variables: { QEH_PROFILE: nightly }
    - if: $CI_PIPELINE_SOURCE == "schedule"
      when: never
    - if: $CI_COMMIT_BRANCH == "{{branch}}"
      variables: { QEH_PROFILE: regression }

qeh-{{app}}-test:
  extends: .qeh-{{app}}
  stage: test
  parallel: {{shards}}
  variables:
    GIT_DEPTH: 0 # impact selection compares with the target branch
  script:
    - npx qeh doctor
    # Merge requests also run the cases their changes affect (FR-EXE-06).
    - IMPACT=""; if [ -n "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" ]; then git fetch -q origin "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" && IMPACT="--impact origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"; fi
    - npx qeh run --app {{app}} --profile "$QEH_PROFILE" $IMPACT --shard "$CI_NODE_INDEX/$CI_NODE_TOTAL"
  artifacts:
    when: always
    expire_in: {{retentionDays}} days
    paths:
      - {{prefix}}apps/{{app}}/results/{{env}}/

qeh-{{app}}-report:
  extends: .qeh-{{app}}
  stage: report
  when: always
  needs: [qeh-{{app}}-test]
  script:
    - mkdir -p all-blobs && find apps/{{app}}/results/{{env}} -path '*/blob/*.zip' -exec cp {} all-blobs/ +
    - npx qeh results merge --app {{app}} --from all-blobs
  after_script:
    # after_script starts in a fresh shell at the project root.
    - cd {{wd}} && npx qeh triage --app {{app}} || true
  artifacts:
    when: always
    expire_in: {{retentionDays}} days
    paths:
      - {{prefix}}apps/{{app}}/results/{{env}}/
    reports:
      junit: {{prefix}}apps/{{app}}/results/{{env}}/*/functional/junit.xml

qeh-{{app}}-audit:
  image: {{image}}
  stage: audit
  # One audit per environment at a time (FR-CI-10).
  resource_group: qeh-{{app}}-{{env}}
  environment:
    name: {{env}}
  before_script:
{{harnessBuildGitlab}}
    - cd {{wd}}
    - npm ci
  script:
    - npx qeh audit --app {{app}}
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule" && $QEH_SCHEDULE == "audit"
  artifacts:
    when: always
    expire_in: {{retentionDays}} days
    paths:
      - {{prefix}}apps/{{app}}/results/{{env}}/
