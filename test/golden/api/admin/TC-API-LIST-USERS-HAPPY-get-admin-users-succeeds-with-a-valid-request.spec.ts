// qeh:generated case=TC-API-LIST-USERS-HAPPY rules=none source=openapi:listUsers#happy hash=79159775d2c07626
// Rendered from apps/todo/cases/api/admin/TC-API-LIST-USERS-HAPPY-get-admin-users-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("admin", () => {
  test("TC-API-LIST-USERS-HAPPY GET /admin/users succeeds with a valid request", { tag: ["@TC-API-LIST-USERS-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-LIST-USERS-HAPPY"},{"type":"source","description":"openapi:listUsers#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /admin/users as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"listUsers","path":"/admin/users"});
        expect([200], "status of GET /admin/users").toContain(res.status());
        expect(await api.schemaErrors(res, {"items":{"properties":{"role":{"type":"string"},"username":{"type":"string"}},"required":["username","role"],"type":"object"},"type":"array"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
