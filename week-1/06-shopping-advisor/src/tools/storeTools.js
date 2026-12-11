import { tool } from "langchain";
import * as z from "zod";
import { searchProduct, filterProducts, checkStock, calculateBundle } from "../services/catalog.js";

const json = (value) => JSON.stringify(value);
const productName = z.string().trim().min(1).max(100).describe("Product name as the customer wrote it, e.g. 'MacBook Air'");

export const searchProductTool = tool(async ({ productName: name }) => json(searchProduct(name)), {
  name: "search_product",
  description:
    "Exact store lookup of ONE product by name: returns our store price (INR), stock, RAM and category, or not-found / ambiguous candidates.",
  schema: z.object({ productName }),
});

export const filterProductsTool = tool(async (criteria) => json(filterProducts(criteria)), {
  name: "filter_products",
  description:
    "List store products in a category ('laptop' or 'accessories'), optionally up to an INCLUSIVE maximum price and a minimum RAM in GB. Returns every match with stock, plus which are purchasable now and which are out of stock.",
  schema: z.object({
    category: z.string().trim().min(1).max(50).describe("'laptop' or 'accessories'"),
    maxPrice: z.number().nonnegative().finite().optional().describe("Maximum price in INR, inclusive"),
    minRamGB: z.number().int().positive().max(512).optional().describe("Minimum RAM in GB, e.g. 16"),
  }),
});

export const checkStockTool = tool(async ({ productName: name }) => json(checkStock(name)), {
  name: "check_stock",
  description: "Check whether ONE store product is available to buy right now and how many units are in stock.",
  schema: z.object({ productName }),
});

/** BONUS tool: combined price of several selected products, checked against a budget. */
export const calculateBundleTool = tool(async (input) => json(calculateBundle(input)), {
  name: "calculate_bundle_price",
  description:
    "Add up store prices for several selected products and quantities (e.g. a laptop plus a mouse) and compare the total with an optional INR budget. Use this instead of adding prices yourself.",
  schema: z.object({
    items: z
      .array(
        z.object({
          productName,
          quantity: z.number().int().min(1).max(10).default(1).describe("Units, 1-10"),
        })
      )
      .min(1)
      .max(10),
    budget: z.number().nonnegative().finite().optional().describe("Budget in INR, inclusive"),
  }),
});

export const storeTools = [searchProductTool, filterProductsTool, checkStockTool, calculateBundleTool];
