// qeh:generated case={{id}} rules={{rules}} source={{source}} hash={{hash}}
// Rendered from {{casePath}}. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '{{testImport}}';
{{#each imports}}
import { {{names}} } from '{{from}}';
{{/each}}

test.describe({{describe}}, () => {
{{#if fixme}}
  test.fixme({{title}}, { tag: {{tags}}, annotation: {{annotations}}{{lockOption}} }, async () => {
    // Waiting for step definitions in tests/steps for the steps marked below.
{{#each steps}}
    // {{label}}{{#if unbound}}  (no step definition){{/if}}
{{/each}}
  });
{{else}}
  test({{title}}, { tag: {{tags}}, annotation: {{annotations}}{{lockOption}} }, async ({{fixtures}}) => {
{{#each steps}}
    await test.step({{labelJson}}, async () => {
      await {{call}};
    });
{{/each}}
  });
{{/if}}
});
