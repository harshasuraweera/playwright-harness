// qeh:generated case=TC-API-ADD-CART-ITEM-NO-AUTH rules=none source=openapi:addCartItem#no-auth hash=c55567a62e808bb4
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-NO-AUTH-post-cart-refuses-an-anonymous-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-NO-AUTH POST /cart refuses an anonymous request", { tag: ["@TC-API-ADD-CART-ITEM-NO-AUTH","@priority-high","@api","@no-auth"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-NO-AUTH"},{"type":"source","description":"openapi:addCartItem#no-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([401], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
