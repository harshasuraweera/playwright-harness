// qeh:generated case=TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE rules=none source=openapi:addCartItem#boundary:quantity-above hash=881016179f1e043a
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE-post-cart-rejects-an-out-of-range-value-for-quantity-100.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE POST /cart rejects an out-of-range value for \"quantity\" = 100", { tag: ["@TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE","@priority-medium","@api","@boundary"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE"},{"type":"source","description":"openapi:addCartItem#boundary:quantity-above"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1,"quantity":100},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
