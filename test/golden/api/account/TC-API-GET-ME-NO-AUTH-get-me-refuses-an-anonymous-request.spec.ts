// qeh:generated case=TC-API-GET-ME-NO-AUTH rules=none source=openapi:getMe#no-auth hash=472a358e240007f9
// Rendered from apps/todo/cases/api/account/TC-API-GET-ME-NO-AUTH-get-me-refuses-an-anonymous-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("account", () => {
  test("TC-API-GET-ME-NO-AUTH GET /me refuses an anonymous request", { tag: ["@TC-API-GET-ME-NO-AUTH","@priority-high","@api","@no-auth"], annotation: [{"type":"case","description":"TC-API-GET-ME-NO-AUTH"},{"type":"source","description":"openapi:getMe#no-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /me as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getMe","path":"/me"});
        expect([401], "status of GET /me").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
