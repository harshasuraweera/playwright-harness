// qeh:generated case=TC-API-REMOVE-CART-ITEM-BAD-AUTH rules=none source=openapi:removeCartItem#bad-auth hash=6ede35ff579202d6
// Rendered from apps/todo/cases/api/cart/TC-API-REMOVE-CART-ITEM-BAD-AUTH-delete-cart-itemid-refuses-invalid-credentials.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-REMOVE-CART-ITEM-BAD-AUTH DELETE /cart/{itemId} refuses invalid credentials", { tag: ["@TC-API-REMOVE-CART-ITEM-BAD-AUTH","@priority-high","@api","@bad-auth"], annotation: [{"type":"case","description":"TC-API-REMOVE-CART-ITEM-BAD-AUTH"},{"type":"source","description":"openapi:removeCartItem#bad-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("Setup: POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart","save":{"itemId":"itemId"}});
        expect([201], "status of POST /cart").toContain(res.status());
      });
      await test.step("DELETE /cart/{itemId} as invalid credentials", async () => {
        const res = await api.send({"auth":"invalid","method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"$itemId"}});
        expect([401], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
