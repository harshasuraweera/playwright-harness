// qeh:generated case=TC-API-ADD-CART-ITEM-MISSING-FIELD-QUANTITY rules=none source=openapi:addCartItem#missing-field:quantity hash=9070b7e58f80645b
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-MISSING-FIELD-QUANTITY-post-cart-rejects-a-request-missing-quantity.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-MISSING-FIELD-QUANTITY POST /cart rejects a request missing \"quantity\"", { tag: ["@TC-API-ADD-CART-ITEM-MISSING-FIELD-QUANTITY","@priority-medium","@api","@missing-field"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-MISSING-FIELD-QUANTITY"},{"type":"source","description":"openapi:addCartItem#missing-field:quantity"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"body":{"productId":1},"method":"POST","operation":"addCartItem","path":"/cart"});
        expect([400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
