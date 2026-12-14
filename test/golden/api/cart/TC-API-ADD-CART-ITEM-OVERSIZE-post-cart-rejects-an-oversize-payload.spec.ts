// qeh:generated case=TC-API-ADD-CART-ITEM-OVERSIZE rules=none source=openapi:addCartItem#oversize hash=c0486dfa76f8b2f8
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-OVERSIZE-post-cart-rejects-an-oversize-payload.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-OVERSIZE POST /cart rejects an oversize payload", { tag: ["@TC-API-ADD-CART-ITEM-OVERSIZE","@priority-medium","@api","@oversize"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-OVERSIZE"},{"type":"source","description":"openapi:addCartItem#oversize"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"qehPadding":"$pad:1100000","quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([413,400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
