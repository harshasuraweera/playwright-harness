// qeh:generated case=TC-API-ADD-CART-ITEM-HAPPY rules=none source=openapi:addCartItem#happy hash=48512fa5ecc04286
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-HAPPY-post-cart-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-HAPPY POST /cart succeeds with a valid request", { tag: ["@TC-API-ADD-CART-ITEM-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-HAPPY"},{"type":"source","description":"openapi:addCartItem#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([201], "status of POST /cart").toContain(res.status());
        expect(await api.schemaErrors(res, {"properties":{"itemId":{"type":"integer"},"productId":{"type":"integer"},"quantity":{"maximum":99,"minimum":1,"type":"integer"}},"required":["itemId","productId","quantity"],"type":"object"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
