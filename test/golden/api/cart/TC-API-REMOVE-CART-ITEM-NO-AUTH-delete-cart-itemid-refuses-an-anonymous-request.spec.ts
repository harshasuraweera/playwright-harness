// qeh:generated case=TC-API-REMOVE-CART-ITEM-NO-AUTH rules=none source=openapi:removeCartItem#no-auth hash=8e86ba1c2e85a214
// Rendered from apps/todo/cases/api/cart/TC-API-REMOVE-CART-ITEM-NO-AUTH-delete-cart-itemid-refuses-an-anonymous-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-REMOVE-CART-ITEM-NO-AUTH DELETE /cart/{itemId} refuses an anonymous request", { tag: ["@TC-API-REMOVE-CART-ITEM-NO-AUTH","@priority-high","@api","@no-auth"], annotation: [{"type":"case","description":"TC-API-REMOVE-CART-ITEM-NO-AUTH"},{"type":"source","description":"openapi:removeCartItem#no-auth"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("Setup: POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart","save":{"itemId":"itemId"}});
        expect([201], "status of POST /cart").toContain(res.status());
      });
      await test.step("DELETE /cart/{itemId} as anonymous", async () => {
        const res = await api.send({"method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"$itemId"}});
        expect([401], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
