// qeh:generated case=TC-API-REMOVE-CART-ITEM-BAD-PARAM-ITEM-ID rules=none source=openapi:removeCartItem#bad-param:itemId hash=214fe43824103d2d
// Rendered from apps/todo/cases/api/cart/TC-API-REMOVE-CART-ITEM-BAD-PARAM-ITEM-ID-delete-cart-itemid-rejects-an-invalid-parameter-itemid-not-a.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-REMOVE-CART-ITEM-BAD-PARAM-ITEM-ID DELETE /cart/{itemId} rejects an invalid parameter \"itemId\" = not-a-number", { tag: ["@TC-API-REMOVE-CART-ITEM-BAD-PARAM-ITEM-ID","@priority-medium","@api","@bad-param"], annotation: [{"type":"case","description":"TC-API-REMOVE-CART-ITEM-BAD-PARAM-ITEM-ID"},{"type":"source","description":"openapi:removeCartItem#bad-param:itemId"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("Setup: POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart","save":{"itemId":"itemId"}});
        expect([201], "status of POST /cart").toContain(res.status());
      });
      await test.step("DELETE /cart/{itemId} as anonymous", async () => {
        const res = await api.send({"method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"not-a-number"}});
        expect([404], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
