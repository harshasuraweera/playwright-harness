# qeh:generated case={{id}} rules={{rules}} source={{source}} hash={{hash}}
# Rendered from {{casePath}}. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
{{featureTags}}
Feature: {{feature}}

  {{scenarioTags}}
  Scenario: {{scenario}}
{{#each steps}}
    {{keyword}} {{text}}
{{/each}}
