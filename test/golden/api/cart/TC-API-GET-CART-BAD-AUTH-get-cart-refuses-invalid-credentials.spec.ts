// qeh:generated case=TC-API-GET-CART-BAD-AUTH rules=none source=openapi:getCart#bad-auth hash=c51a4db8e66b4f8b
// Rendered from apps/todo/cases/api/cart/TC-API-GET-CART-BAD-AUTH-get-cart-refuses-invalid-credentials.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-GET-CART-BAD-AUTH GET /cart refuses invalid credentials", { tag: ["@TC-API-GET-CART-BAD-AUTH","@priority-high","@api","@bad-auth"], annotation: [{"type":"case","description":"TC-API-GET-CART-BAD-AUTH"},{"type":"source","description":"openapi:getCart#bad-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /cart as invalid credentials", async () => {
        const res = await api.send({"auth":"invalid","method":"GET","operation":"getCart","path":"/cart"});
        expect([401], "status of GET /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
