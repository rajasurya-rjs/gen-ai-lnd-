import { test } from "node:test";
import assert from "node:assert/strict";
import { searchProduct, filterProducts, checkStock, calculateBundle, parseRamGB } from "../src/services/catalog.js";
import { products } from "../src/data/products.js";

const names = (r) => r.products.map((p) => p.name);

test("search_product: MacBook Air costs INR 90,000", () => {
  const r = searchProduct("MacBook Air");
  assert.equal(r.found, true);
  assert.equal(r.matchType, "exact");
  assert.equal(r.product.priceINR, 90000);
  assert.equal(r.product.price, "INR 90,000");
});

test("search_product: case/spacing tolerant, unique partial match, variant note", () => {
  assert.equal(searchProduct("  macbook   AIR ").product.name, "MacBook Air");
  assert.equal(searchProduct("asus").product.name, "ASUS Vivobook");
  const variant = searchProduct("MacBook Air M2");
  assert.equal(variant.product.name, "MacBook Air");
  assert.match(variant.note, /without the details "m2"/);
});

test("search_product: unknown and ambiguous names", () => {
  const unknown = searchProduct("HP Pavilion");
  assert.equal(unknown.found, false);
  assert.equal(unknown.availableProducts.length, 6);
  const many = searchProduct("book"); // no token match -> not found, not a fuzzy guess
  assert.equal(many.found, false);
  const dataset = [...products, { id: 7, name: "ASUS Zenbook", category: "laptop", price: 70000, stock: 1, ram: "16GB" }];
  const ambiguous = searchProduct("ASUS", dataset);
  assert.equal(ambiguous.ambiguous, true);
  assert.deepEqual(ambiguous.candidates, ["ASUS Vivobook", "ASUS Zenbook"]);
});

test("filter_products: laptops <= 60000 -> Lenovo, ASUS, Dell (inclusive), with stock", () => {
  const r = filterProducts({ category: "laptop", maxPrice: 60000 });
  assert.deepEqual(names(r), ["Lenovo IdeaPad", "ASUS Vivobook", "Dell Inspiron"]);
  assert.deepEqual(r.outOfStock, ["Dell Inspiron"]);
  assert.deepEqual(r.purchasableNow, ["Lenovo IdeaPad", "ASUS Vivobook"]);
  assert.equal(r.products.find((p) => p.name === "Dell Inspiron").availability, "out of stock");
});

test("filter_products: price equal to budget is included; one rupee less excludes it", () => {
  assert.ok(names(filterProducts({ category: "laptop", maxPrice: 60000 })).includes("Dell Inspiron"));
  assert.ok(!names(filterProducts({ category: "laptop", maxPrice: 59999 })).includes("Dell Inspiron"));
  assert.deepEqual(names(filterProducts({ category: "laptop", maxPrice: 0 })), []);
});

test("filter_products: 16GB within 60000 -> ASUS (available) + Dell (out of stock)", () => {
  const r = filterProducts({ category: "laptops", maxPrice: 60000, minRamGB: 16 });
  assert.deepEqual(names(r), ["ASUS Vivobook", "Dell Inspiron"]);
  assert.deepEqual(r.purchasableNow, ["ASUS Vivobook"]);
});

test("filter_products: unavailable RAM requirement and accessories without RAM", () => {
  assert.equal(filterProducts({ category: "laptop", minRamGB: 32 }).count, 0);
  const acc = filterProducts({ category: "accessory", minRamGB: 8 });
  assert.equal(acc.count, 0);
  assert.equal(acc.excludedWithoutRamSpec, 2);
  assert.deepEqual(names(filterProducts({ category: "Accessories" })), ["Logitech Mouse", "Mechanical Keyboard"]);
});

test("filter_products: unknown category", () => {
  const r = filterProducts({ category: "phones" });
  assert.equal(r.found, false);
  assert.deepEqual(r.knownCategories, ["laptop", "accessories"]);
});

test("check_stock: Dell out of stock, ASUS in stock, unknown not found", () => {
  assert.deepEqual(checkStock("Dell Inspiron"), {
    found: true,
    name: "Dell Inspiron",
    stock: 0,
    available: false,
    message: "Dell Inspiron is out of stock and cannot be bought right now.",
  });
  assert.equal(checkStock("asus vivobook").available, true);
  assert.equal(checkStock("iPhone").found, false);
});

test("parseRamGB", () => {
  assert.equal(parseRamGB("16GB"), 16);
  assert.equal(parseRamGB(" 8 gb"), 8);
  assert.equal(parseRamGB(undefined), null);
  assert.equal(parseRamGB("lots"), null);
});

test("bonus calculate_bundle: laptop + accessories vs INR 60,000", () => {
  const r = calculateBundle({ items: [{ productName: "ASUS Vivobook", quantity: 1 }, { productName: "Logitech Mouse", quantity: 1 }, { productName: "Mechanical Keyboard", quantity: 1 }], budget: 60000 });
  assert.equal(r.totalINR, 60000);
  assert.equal(r.withinBudget, true);
  assert.equal(r.remainingINR, 0);
  const over = calculateBundle({ items: [{ productName: "Dell Inspiron", quantity: 1 }, { productName: "Logitech Mouse", quantity: 2 }], budget: 60000 });
  assert.equal(over.totalINR, 63000);
  assert.equal(over.overBudgetByINR, 3000);
  assert.deepEqual(over.warnings, ["Dell Inspiron is out of stock"]);
});

test("bonus calculate_bundle: stock shortage and unknown products", () => {
  assert.deepEqual(calculateBundle({ items: [{ productName: "MacBook Air", quantity: 4 }] }).warnings, ["Only 3 unit(s) of MacBook Air in stock"]);
  const bad = calculateBundle({ items: [{ productName: "Pixel 9", quantity: 1 }] });
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /Pixel 9/);
});
