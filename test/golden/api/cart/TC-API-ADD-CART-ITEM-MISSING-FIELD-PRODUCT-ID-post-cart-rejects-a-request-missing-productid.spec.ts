// qeh:generated case=TC-API-ADD-CART-ITEM-MISSING-FIELD-PRODUCT-ID rules=none source=openapi:addCartItem#missing-field:productId hash=5530bd087f9f6dd6
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-MISSING-FIELD-PRODUCT-ID-post-cart-rejects-a-request-missing-productid.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-MISSING-FIELD-PRODUCT-ID POST /cart rejects a request missing \"productId\"", { tag: ["@TC-API-ADD-CART-ITEM-MISSING-FIELD-PRODUCT-ID","@priority-medium","@api","@missing-field"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-MISSING-FIELD-PRODUCT-ID"},{"type":"source","description":"openapi:addCartItem#missing-field:productId"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"quantity":2},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
