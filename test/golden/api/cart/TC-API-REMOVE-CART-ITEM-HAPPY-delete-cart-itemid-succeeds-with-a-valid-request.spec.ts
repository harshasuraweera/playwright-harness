// qeh:generated case=TC-API-REMOVE-CART-ITEM-HAPPY rules=none source=openapi:removeCartItem#happy hash=ad9453402638f346
// Rendered from apps/todo/cases/api/cart/TC-API-REMOVE-CART-ITEM-HAPPY-delete-cart-itemid-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-REMOVE-CART-ITEM-HAPPY DELETE /cart/{itemId} succeeds with a valid request", { tag: ["@TC-API-REMOVE-CART-ITEM-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-REMOVE-CART-ITEM-HAPPY"},{"type":"source","description":"openapi:removeCartItem#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("Setup: POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart","save":{"itemId":"itemId"}});
        expect([201], "status of POST /cart").toContain(res.status());
      });
      await test.step("DELETE /cart/{itemId} as anonymous", async () => {
        const res = await api.send({"method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"$itemId"}});
        expect([204], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
