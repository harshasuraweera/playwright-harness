// qeh:generated case=TC-API-GET-PRODUCT-HAPPY rules=none source=openapi:getProduct#happy hash=8c3337371e6ad544
// Rendered from apps/todo/cases/api/products/TC-API-GET-PRODUCT-HAPPY-get-products-productid-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("products", () => {
  test("TC-API-GET-PRODUCT-HAPPY GET /products/{productId} succeeds with a valid request", { tag: ["@TC-API-GET-PRODUCT-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-GET-PRODUCT-HAPPY"},{"type":"source","description":"openapi:getProduct#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /products/{productId} as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getProduct","path":"/products/{productId}","pathParams":{"productId":1}});
        expect([200], "status of GET /products/{productId}").toContain(res.status());
        expect(await api.schemaErrors(res, {"properties":{"id":{"type":"integer"},"name":{"type":"string"},"price":{"type":"number"},"stock":{"minimum":0,"type":"integer"}},"required":["id","name","price","stock"],"type":"object"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
