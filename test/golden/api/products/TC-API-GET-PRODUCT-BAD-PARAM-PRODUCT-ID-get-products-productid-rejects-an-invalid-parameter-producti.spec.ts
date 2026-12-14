// qeh:generated case=TC-API-GET-PRODUCT-BAD-PARAM-PRODUCT-ID rules=none source=openapi:getProduct#bad-param:productId hash=e3810b725c8b434a
// Rendered from apps/todo/cases/api/products/TC-API-GET-PRODUCT-BAD-PARAM-PRODUCT-ID-get-products-productid-rejects-an-invalid-parameter-producti.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("products", () => {
  test("TC-API-GET-PRODUCT-BAD-PARAM-PRODUCT-ID GET /products/{productId} rejects an invalid parameter \"productId\" = not-a-number", { tag: ["@TC-API-GET-PRODUCT-BAD-PARAM-PRODUCT-ID","@priority-medium","@api","@bad-param"], annotation: [{"type":"case","description":"TC-API-GET-PRODUCT-BAD-PARAM-PRODUCT-ID"},{"type":"source","description":"openapi:getProduct#bad-param:productId"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /products/{productId} as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"getProduct","path":"/products/{productId}","pathParams":{"productId":"not-a-number"}});
        expect([404], "status of GET /products/{productId}").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
