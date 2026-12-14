// qeh:generated case=TC-API-ADD-CART-ITEM-CONTENT-TYPE rules=none source=openapi:addCartItem#content-type hash=064c2650086cb5aa
// Rendered from apps/todo/cases/api/cart/TC-API-ADD-CART-ITEM-CONTENT-TYPE-post-cart-rejects-an-unsupported-content-type.case.yaml. Edit the case or the OpenAPI description, not this file. Hand-edited tests must carry the manual-edit tag.
import { expect, test } from '@playwright/test';
import { ApiSession } from '@harshasuraweera/playwright-harness/api';

test.describe("cart", () => {
  test("TC-API-ADD-CART-ITEM-CONTENT-TYPE POST /cart rejects an unsupported content type", { tag: ["@TC-API-ADD-CART-ITEM-CONTENT-TYPE","@priority-medium","@api","@content-type"], annotation: [{"type":"case","description":"TC-API-ADD-CART-ITEM-CONTENT-TYPE"},{"type":"source","description":"openapi:addCartItem#content-type"}] }, async ({ playwright, baseURL }) => {
    const api = new ApiSession(playwright, baseURL!, "/api", {"in":"cookie","name":"sid"});
    try {
      await test.step("POST /cart as anonymous", async () => {
        const res = await api.send({"contentType":"text/plain","method":"POST","operation":"addCartItem","path":"/cart","rawBody":"qeh plain text"});
        expect([415,400], "status of POST /cart").toContain(res.status());
      });
    } finally {
      await api.cleanup([]);
      await api.dispose();
    }
  });
});
