// qeh:generated case=TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM rules=none source=openapi:addCartItem#flow:removeCartItem hash=144063adb4ba2479
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM-post-cart-supports-create-delete-and-repeat-delete-with-remo.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM POST /cart supports create, delete and repeat delete with removeCartItem", { tag: ["@TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM","@priority-medium","@api","@flow"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM"},{"type":"source","description":"openapi:addCartItem#flow:removeCartItem"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("Setup: POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart","save":{"itemId":"itemId"}});
        expect([201], "status of POST /cart").toContain(res.status());
      });
      await test.step("Setup: DELETE /cart/{itemId} as anonymous", async () => {
        const res = await api.send({"method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"$itemId"}});
        expect([204], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
      await test.step("DELETE /cart/{itemId} as anonymous", async () => {
        const res = await api.send({"method":"DELETE","operation":"removeCartItem","path":"/cart/{itemId}","pathParams":{"itemId":"$itemId"}});
        expect([404], "status of DELETE /cart/{itemId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
