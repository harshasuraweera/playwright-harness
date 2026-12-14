// qeh:generated case=TC-API-GET-CART-NO-AUTH rules=none source=openapi:getCart#no-auth hash=43c5733e201bb3fa
// Rendered from apps/todo/cases/api/cart/TC-API-GET-CART-NO-AUTH-get-cart-refuses-an-anonymous-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-GET-CART-NO-AUTH GET /cart refuses an anonymous request", { tag: ["@TC-API-GET-CART-NO-AUTH","@priority-high","@api","@no-auth"], annotation: [{"type":"case","description":"TC-API-GET-CART-NO-AUTH"},{"type":"source","description":"openapi:getCart#no-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /cart as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getCart","path":"/cart"});
        expect([401], "status of GET /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
