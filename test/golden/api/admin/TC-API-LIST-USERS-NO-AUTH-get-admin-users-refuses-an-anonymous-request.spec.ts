// qeh:generated case=TC-API-LIST-USERS-NO-AUTH rules=none source=openapi:listUsers#no-auth hash=2775a88c415be551
// Rendered from apps/todo/cases/api/admin/TC-API-LIST-USERS-NO-AUTH-get-admin-users-refuses-an-anonymous-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("admin", () => {
  test("TC-API-LIST-USERS-NO-AUTH GET /admin/users refuses an anonymous request", { tag: ["@TC-API-LIST-USERS-NO-AUTH","@priority-high","@api","@no-auth"], annotation: [{"type":"case","description":"TC-API-LIST-USERS-NO-AUTH"},{"type":"source","description":"openapi:listUsers#no-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /admin/users as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"listUsers","path":"/admin/users"});
        expect([401], "status of GET /admin/users").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
