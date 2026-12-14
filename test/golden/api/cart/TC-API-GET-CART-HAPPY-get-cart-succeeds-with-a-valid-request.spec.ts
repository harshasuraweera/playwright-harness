// qeh:generated case=TC-API-GET-CART-HAPPY rules=none source=openapi:getCart#happy hash=0d1a20cf404ad795
// Rendered from apps/todo/cases/api/cart/TC-API-GET-CART-HAPPY-get-cart-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-GET-CART-HAPPY GET /cart succeeds with a valid request", { tag: ["@TC-API-GET-CART-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-GET-CART-HAPPY"},{"type":"source","description":"openapi:getCart#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /cart as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getCart","path":"/cart"});
        expect([200], "status of GET /cart").toContain(res.status());
        expect(await api.schemaErrors(res, {"items":{"properties":{"itemId":{"type":"integer"},"productId":{"type":"integer"},"quantity":{"maximum":99,"minimum":1,"type":"integer"}},"required":["itemId","productId","quantity"],"type":"object"},"type":"array"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
