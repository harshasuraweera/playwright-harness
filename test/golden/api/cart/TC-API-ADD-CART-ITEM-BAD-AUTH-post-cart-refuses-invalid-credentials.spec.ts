// qeh:generated case=TC-API-ADD-CART-ITEM-BAD-AUTH rules=none source=openapi:addCartItem#bad-auth hash=9e76b93ed8c6abba
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-BAD-AUTH-post-cart-refuses-invalid-credentials.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-BAD-AUTH POST /cart refuses invalid credentials", { tag: ["@TC-API-ADD-CART-ITEM-BAD-AUTH","@priority-high","@api","@bad-auth"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-BAD-AUTH"},{"type":"source","description":"openapi:addCartItem#bad-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as invalid credentials", async () => {
        const res = await api.send({"auth":"invalid","body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([401], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
