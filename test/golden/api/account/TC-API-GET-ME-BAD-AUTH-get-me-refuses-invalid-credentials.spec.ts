// qeh:generated case=TC-API-GET-ME-BAD-AUTH rules=none source=openapi:getMe#bad-auth hash=feb8cfca89c6ea47
// Rendered from apps/todo/cases/api/account/TC-API-GET-ME-BAD-AUTH-get-me-refuses-invalid-credentials.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("account", () => {
  test("TC-API-GET-ME-BAD-AUTH GET /me refuses invalid credentials", { tag: ["@TC-API-GET-ME-BAD-AUTH","@priority-high","@api","@bad-auth"], annotation: [{"type":"case","description":"TC-API-GET-ME-BAD-AUTH"},{"type":"source","description":"openapi:getMe#bad-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /me as invalid credentials", async () => {
        const res = await api.send({"auth":"invalid","method":"GET","operation":"getMe","path":"/me"});
        expect([401], "status of GET /me").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
