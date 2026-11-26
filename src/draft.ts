// Research for listing a product for sale: Mercado Libre's category and attribute rules, and what comparable listings charge.
import { z } from "zod";
import { prune, type Product } from "./parse";
import type { Condition, Session } from "./search";

const API = "https://api.mercadolibre.com";
/** Attributes with more suggested values than this are free text in practice; listing them all costs tokens. */
const MAX_VALUES = 20;

const Prediction = z.array(z.object({ category_id: z.string(), category_name: z.string(), domain_name: z.string().optional() }));
const CategoryInfo = z.object({
  id: z.string(),
  name: z.string(),
  path_from_root: z.array(z.object({ name: z.string() })),
  settings: z.object({
    max_title_length: z.number(),
    max_pictures_per_item: z.number().optional(),
    item_conditions: z.array(z.string()).optional(),
    listing_allowed: z.boolean().optional(),
  }),
});
const RawAttribute = z.object({
  id: z.string(),
  name: z.string(),
  value_type: z.string(),
  tags: z.record(z.string(), z.unknown()).default({}),
  relevance: z.number().optional(),
  hint: z.string().nullish(),
  values: z.array(z.object({ name: z.string() })).optional(),
  allowed_units: z.array(z.object({ name: z.string() })).optional(),
});
type RawAttribute = z.infer<typeof RawAttribute>;

export const Attribute = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().describe("string, number, number_unit, boolean or list (one of values)"),
  conditional: z.literal(true).optional().describe("Required only in some cases, e.g. a GTIN when the product has a barcode"),
  multivalued: z.literal(true).optional(),
  values: z.array(z.string()).optional().describe(`Accepted or suggested values, when there are at most ${MAX_VALUES}`),
  units: z.array(z.string()).optional(),
  hint: z.string().optional(),
});
export type Attribute = z.infer<typeof Attribute>;

const Comparable = z.object({ title: z.string(), price: z.number(), sold: z.number().optional(), url: z.string() });

export const Draft = z.object({
  query: z.string(),
  condition: z.string(),
  category: z.object({ id: z.string(), name: z.string(), path: z.array(z.string()) }),
  otherCategories: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .optional()
    .describe("Other categories Mercado Libre predicted for the query; pass one as category to draft for it instead"),
  title: z.object({ maxLength: z.number() }),
  maxPictures: z.number().optional(),
  attributes: z.object({
    required: z.array(Attribute),
    recommended: z.array(Attribute).describe("Optional, but they feed search filters and the specs table buyers compare"),
  }),
  market: z.object({
    url: z.string().describe("The search the comparables come from"),
    compared: z.number().describe("Listings on the first results page in this category and condition"),
    prices: z
      .object({ min: z.number(), p25: z.number(), median: z.number(), p75: z.number(), max: z.number() })
      .optional()
      .describe("Cash prices of the comparables, integer COP"),
    freeShipping: z.number().optional().describe("How many comparables ship free"),
    catalogProducts: z
      .array(z.object({ id: z.string(), title: z.string(), price: z.number(), purchaseOptions: z.string().optional() }))
      .optional()
      .describe(
        "The first catalog products among the comparables, price being the buy box's. A listing of one of them " +
          "competes in its buy box; get_offers lists its sellers",
      ),
    bestSellers: z.array(Comparable).optional().describe("Comparables with the most units sold: titles that sell"),
  }),
});
export type Draft = z.infer<typeof Draft>;

async function api<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Mercado Libre's API answered HTTP ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** The attributes a seller fills in for `condition`, split into required and recommended; internal ones are left out. */
export function sellerAttributes(raw: RawAttribute[], condition: Condition): Draft["attributes"] {
  const required: Attribute[] = [];
  const recommended: Attribute[] = [];
  for (const a of raw) {
    const t = a.tags;
    if (t.hidden || t.read_only || t.fixed || t[`${condition}_hidden`] || a.value_type === "picture_id") continue;
    const values = a.value_type === "boolean" ? [] : (a.values ?? []).map((v) => v.name);
    const attr: Attribute = {
      id: a.id,
      name: a.name,
      type: a.value_type,
      conditional: !t.required && !t.catalog_required && t.conditional_required ? true : undefined,
      multivalued: t.multivalued ? true : undefined,
      values: values.length && values.length <= MAX_VALUES ? values : undefined,
      units: a.allowed_units?.length ? a.allowed_units.map((u) => u.name) : undefined,
      hint: a.hint ?? undefined,
    };
    if (t.required || t.catalog_required || t.conditional_required) required.push(attr);
    else if (a.relevance === 1) recommended.push(attr);
  }
  return { required, recommended };
}

/** Nearest-rank percentile of sorted numbers. */
const percentile = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;

/** What listings in the same category charge and how they are titled. */
export function marketSummary(products: Product[], categoryId: string, url: string): Draft["market"] {
  const comparables = products.filter((p) => p.category === categoryId && !p.currency);
  const prices = comparables.map((p) => p.price).sort((a, b) => a - b);
  // A catalog card stands for every seller of the product, so the first card per product is the whole story.
  const catalog = new Map<string, Product>();
  for (const p of comparables) if (p.catalogProductId && !catalog.has(p.catalogProductId)) catalog.set(p.catalogProductId, p);
  return {
    url,
    compared: comparables.length,
    prices: prices.length
      ? { min: prices[0]!, p25: percentile(prices, 0.25), median: percentile(prices, 0.5), p75: percentile(prices, 0.75), max: prices.at(-1)! }
      : undefined,
    freeShipping: comparables.filter((p) => /gratis/i.test(p.shipping ?? "")).length,
    catalogProducts: [...catalog.values()]
      .slice(0, 3)
      .map((p) => ({ id: p.catalogProductId!, title: p.title, price: p.price, purchaseOptions: p.purchaseOptions })),
    bestSellers: comparables
      .filter((p) => p.sold)
      .sort((a, b) => b.sold! - a.sold!)
      .slice(0, 5)
      .map(({ title, price, sold, url }) => ({ title, price, sold, url })),
  };
}

const CATEGORY_ID = /^MCO\d+$/i;

/**
 * Gather what a seller needs to list `query` on Mercado Libre Colombia: the category (predicted unless given), its
 * title limit and attributes, and the prices and titles of comparable listings. Nothing is published.
 */
export async function draftListing(
  session: Session,
  query: string,
  o: { condition?: Condition; category?: string } = {},
): Promise<Draft> {
  const condition = o.condition ?? "new";
  let categoryId = o.category?.trim().toUpperCase();
  let others: { id: string; name: string }[] = [];
  if (categoryId) {
    if (!CATEGORY_ID.test(categoryId)) throw new RangeError(`Not a category id like MCO3697: ${o.category}`);
  } else {
    // Category and attribute rules come from the public API, which needs no session.
    const predicted = await api(`/sites/MCO/domain_discovery/search?limit=4&q=${encodeURIComponent(query)}`, Prediction);
    if (!predicted.length) throw new RangeError(`Mercado Libre suggested no category for '${query}'. Describe the product, or pass a category id.`);
    categoryId = predicted[0]!.category_id;
    others = predicted.slice(1).map((p) => ({ id: p.category_id, name: p.category_name }));
  }
  const [category, attributes, search] = await Promise.all([
    api(`/categories/${categoryId}`, CategoryInfo),
    api(`/categories/${categoryId}/attributes`, z.array(RawAttribute)),
    session.search(query, { condition }),
  ]);
  if (category.settings.listing_allowed === false) {
    throw new RangeError(`${category.name} (${category.id}) takes no listings; pick one of its subcategories.`);
  }
  return prune({
    query,
    condition,
    category: { id: category.id, name: category.name, path: category.path_from_root.map((c) => c.name) },
    otherCategories: others.length ? others : undefined,
    title: { maxLength: category.settings.max_title_length },
    maxPictures: category.settings.max_pictures_per_item,
    attributes: sellerAttributes(attributes, condition),
    market: marketSummary(search.products, category.id, search.url),
  });
}
