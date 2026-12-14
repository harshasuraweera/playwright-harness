// qeh:generated case=TC-API-LIST-USERS-BAD-AUTH rules=none source=openapi:listUsers#bad-auth hash=53a3f8f4dcfeecc6
// Rendered from apps/todo/cases/api/admin/TC-API-LIST-USERS-BAD-AUTH-get-admin-users-refuses-invalid-credentials.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("admin", () => {
  test("TC-API-LIST-USERS-BAD-AUTH GET /admin/users refuses invalid credentials", { tag: ["@TC-API-LIST-USERS-BAD-AUTH","@priority-high","@api","@bad-auth"], annotation: [{"type":"case","description":"TC-API-LIST-USERS-BAD-AUTH"},{"type":"source","description":"openapi:listUsers#bad-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /admin/users as invalid credentials", async () => {
        const res = await api.send({"auth":"invalid","method":"GET","operation":"listUsers","path":"/admin/users"});
        expect([401], "status of GET /admin/users").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
