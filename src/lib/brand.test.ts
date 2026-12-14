import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME, productName } from "./brand";

describe("product name", () => {
  it("uses Silas", () => {
    expect(productName()).toBe("Silas");
  });

  it.each(["index.html", "src/windows/rail.html"])("%s starts with the product name", (page) => {
    const html = readFileSync(new URL(`../../${page}`, import.meta.url), "utf8");
    expect(html).toContain(`<title>${PRODUCT_NAME}</title>`);
  });
});
