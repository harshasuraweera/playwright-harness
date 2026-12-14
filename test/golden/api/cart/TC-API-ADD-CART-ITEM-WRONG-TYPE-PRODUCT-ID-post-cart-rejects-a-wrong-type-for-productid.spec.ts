// qeh:generated case=TC-API-ADD-CART-ITEM-WRONG-TYPE-PRODUCT-ID rules=none source=openapi:addCartItem#wrong-type:productId hash=76ab0fbdc4758834
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-WRONG-TYPE-PRODUCT-ID-post-cart-rejects-a-wrong-type-for-productid.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-WRONG-TYPE-PRODUCT-ID POST /cart rejects a wrong type for \"productId\"", { tag: ["@TC-API-ADD-CART-ITEM-WRONG-TYPE-PRODUCT-ID","@priority-medium","@api","@wrong-type"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-WRONG-TYPE-PRODUCT-ID"},{"type":"source","description":"openapi:addCartItem#wrong-type:productId"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":"not-a-number","quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
