// qeh:generated case={{id}} rules={{rules}} source={{source}} hash={{hash}}
// Rendered from {{casePath}}. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe({{describe}}, () => {
  test({{title}}, { tag: {{tags}}, annotation: {{annotations}}{{lockOption}} }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, {{server}}, {{security}});
    try {
{{#each steps}}
      await test.step({{label}}, async () => {
        const res = await api.send({{request}});
{{#if anyClientError}}
        expect(res.status(), {{message}}).toBeGreaterThanOrEqual(400);
        expect(res.status(), {{message}}).toBeLessThan(500);
{{else}}
        expect({{statuses}}, {{message}}).toContain(res.status());
{{/if}}
{{#if schema}}
        expect(await api.schemaErrors(res, {{schema}})).toEqual([]);
{{/if}}
      });
{{/each}}
    } finally {
      await api.cleanup({{cleanup}});
      await api.dispose();
    }
  });
});
