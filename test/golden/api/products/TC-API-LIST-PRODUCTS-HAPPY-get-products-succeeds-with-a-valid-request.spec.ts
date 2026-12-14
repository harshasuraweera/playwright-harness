// qeh:generated case=TC-API-LIST-PRODUCTS-HAPPY rules=none source=openapi:listProducts#happy hash=d71c4b850378fe76
// Rendered from apps/todo/cases/api/products/TC-API-LIST-PRODUCTS-HAPPY-get-products-succeeds-with-a-valid-request.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("products", () => {
  test("TC-API-LIST-PRODUCTS-HAPPY GET /products succeeds with a valid request", { tag: ["@TC-API-LIST-PRODUCTS-HAPPY","@priority-high","@api","@happy"], annotation: [{"type":"case","description":"TC-API-LIST-PRODUCTS-HAPPY"},{"type":"source","description":"openapi:listProducts#happy"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("GET /products as anonymous", async () => {
        const res = await api.send({"method":"GET","operation":"listProducts","path":"/products"});
        expect([200], "status of GET /products").toContain(res.status());
        expect(await api.schemaErrors(res, {"items":{"properties":{"id":{"type":"integer"},"name":{"type":"string"},"price":{"type":"number"},"stock":{"minimum":0,"type":"integer"}},"required":["id","name","price","stock"],"type":"object"},"type":"array"})).toEqual([]);
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
