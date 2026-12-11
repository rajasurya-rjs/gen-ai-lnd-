import { test } from "node:test";
import assert from "node:assert/strict";
import { searchProductTool, filterProductsTool, checkStockTool, calculateBundleTool, storeTools } from "../src/tools/storeTools.js";

const call = async (t, args) => JSON.parse(await t.invoke(args));

test("three required custom tools + bonus tool with zod schemas", () => {
  assert.deepEqual(storeTools.map((t) => t.name), ["search_product", "filter_products", "check_stock", "calculate_bundle_price"]);
});

test("valid invocations", async () => {
  assert.equal((await call(searchProductTool, { productName: "MacBook Air" })).product.priceINR, 90000);
  assert.equal((await call(filterProductsTool, { category: "laptop", maxPrice: 60000 })).count, 3);
  assert.equal((await call(checkStockTool, { productName: "Dell Inspiron" })).available, false);
  const bundle = await call(calculateBundleTool, { items: [{ productName: "Logitech Mouse" }] });
  assert.equal(bundle.lines[0].quantity, 1, "quantity defaults to 1");
});

test("invalid arguments are rejected by the schemas", async () => {
  await assert.rejects(filterProductsTool.invoke({ category: "laptop", maxPrice: -1 }), /did not match expected schema/);
  await assert.rejects(filterProductsTool.invoke({ category: "laptop", maxPrice: "60000" }), /did not match expected schema/);
  await assert.rejects(filterProductsTool.invoke({ category: "laptop", minRamGB: 0 }), /did not match expected schema/);
  await assert.rejects(filterProductsTool.invoke({ maxPrice: 100 }), /did not match expected schema/);
  await assert.rejects(searchProductTool.invoke({ productName: "" }), /did not match expected schema/);
  await assert.rejects(calculateBundleTool.invoke({ items: [] }), /did not match expected schema/);
  await assert.rejects(calculateBundleTool.invoke({ items: [{ productName: "Logitech Mouse", quantity: 0 }] }), /did not match expected schema/);
});
