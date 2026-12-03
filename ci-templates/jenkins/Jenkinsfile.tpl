// qeh:generated ci provider=jenkins app={{app}} hash={{hash}}
// Regenerate with "npx qeh ci generate --provider jenkins". Test logic lives in qeh (FR-CI-01).
// Credentials: "Secret text" credentials named {{secretNames}}, bound below and masked in logs.
pipeline {
  agent {
    docker {
      image '{{image}}'
      args '--ipc=host'
    }
  }
  options {
    // One run per environment at a time (FR-CI-10).
    disableConcurrentBuilds()
    timeout(time: 90, unit: 'MINUTES')
    buildDiscarder(logRotator(daysToKeepStr: '{{retentionDays}}'))
  }
  triggers {
    cron('H 2 * * *')
  }
  parameters {
    choice(name: 'QEH_PROFILE', choices: ['regression', 'pr', 'nightly', 'smoke'], description: 'qeh profile')
  }
  environment {
    CI = 'true'
    HOME = "${WORKSPACE}"
{{secretsEnv}}
  }
  stages {
    stage('Install') {
      steps {
{{harnessBuildJenkins}}
        sh '{{cd}}npm ci'
        sh '{{cd}}npx qeh doctor'
      }
    }
    stage('Test') {
      matrix {
        axes {
          axis {
            name 'SHARD'
            values {{shardValues}}
          }
        }
        stages {
          stage('Shard') {
            steps {
              // Pull-request builds (multibranch CHANGE_TARGET) also run the cases their changes affect (FR-EXE-06).
              sh "{{cd}}npx qeh run --app {{app}} --profile ${params.QEH_PROFILE} ${env.CHANGE_TARGET ? '--impact origin/' + env.CHANGE_TARGET : ''} --shard ${SHARD}/{{shards}}"
            }
          }
        }
      }
    }
  }
  post {
    always {
      sh "{{cd}}mkdir -p all-blobs && find apps/{{app}}/results/{{env}} -path '*/blob/*.zip' -exec cp {} all-blobs/ + && npx qeh results merge --app {{app}} --from all-blobs || true"
      sh '{{cd}}npx qeh triage --app {{app}} || true'
      junit allowEmptyResults: true, testResults: '{{prefix}}apps/{{app}}/results/{{env}}/*/functional/junit.xml'
      archiveArtifacts artifacts: '{{prefix}}apps/{{app}}/results/{{env}}/**', allowEmptyArchive: true
      publishHTML(target: [reportName: 'qeh {{app}}', reportDir: '{{prefix}}apps/{{app}}/results/{{env}}', reportFiles: '*/functional/report/index.html', keepAll: true, alwaysLinkToLastBuild: true, allowMissing: true])
    }
  }
}
