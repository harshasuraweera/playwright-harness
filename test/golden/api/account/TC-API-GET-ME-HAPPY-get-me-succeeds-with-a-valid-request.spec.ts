// qeh:generated case=TC-API-GET-ME-HAPPY rules=none source=openapi:getMe#happy hash=749c5f3f9f5407ad
// Rendered from apps/todo/cases/api/account/TC-API-GET-ME-HAPPY-get-me-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("account", () => {
  test("TC-API-GET-ME-HAPPY GET /me succeeds with a valid request", { tag: ["@TC-API-GET-ME-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-GET-ME-HAPPY"},{"type":"source","description":"openapi:getMe#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /me as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getMe","path":"/me"});
        expect([200], "status of GET /me").toContain(res.status());
        expect(await api.schemaErrors(res, {"properties":{"name":{"type":"string"},"role":{"enum":["customer","admin"],"type":"string"},"username":{"type":"string"}},"required":["username","role","name"],"type":"object"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
