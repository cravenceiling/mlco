import { describe, expect, test } from "bun:test";
import { marketSummary, sellerAttributes } from "./draft";
import type { Product } from "./parse";

// /categories/{id}/attributes entries, cut down to the parts the draft reads.
const attrs = [
  { id: "BRAND", name: "Marca", value_type: "string", tags: { required: true, catalog_required: true }, relevance: 1, hint: "Escribe la marca real." },
  { id: "MODEL", name: "Modelo", value_type: "string", tags: { catalog_required: true }, relevance: 1 },
  { id: "GTIN", name: "Código universal de producto", value_type: "string", tags: { conditional_required: true, multivalued: true, used_hidden: true }, relevance: 1 },
  { id: "MAIN_COLOR", name: "Color principal", value_type: "list", tags: {}, relevance: 1, values: [{ name: "Negro" }, { name: "Blanco" }] },
  { id: "IS_WIRELESS", name: "Es inalámbrico", value_type: "boolean", tags: {}, relevance: 1, values: [{ name: "Sí" }, { name: "No" }] },
  { id: "BATTERY", name: "Duración de la batería", value_type: "number_unit", tags: {}, relevance: 1, allowed_units: [{ name: "h" }] },
  { id: "PACKAGE_WEIGHT", name: "Peso del paquete", value_type: "number_unit", tags: { hidden: true, read_only: true }, relevance: 1 },
  { id: "SUBTEL_CODE", name: "Código SUBTEL", value_type: "picture_id", tags: {}, relevance: 1 },
  { id: "IMPEDANCE", name: "Impedancia", value_type: "number_unit", tags: {}, relevance: 2 },
];

describe("sellerAttributes", () => {
  test("splits what a seller fills in into required and recommended, leaving internal fields out", () => {
    expect(sellerAttributes(attrs, "new")).toEqual({
      required: [
        { id: "BRAND", name: "Marca", type: "string", hint: "Escribe la marca real." },
        { id: "MODEL", name: "Modelo", type: "string" },
        { id: "GTIN", name: "Código universal de producto", type: "string", conditional: true, multivalued: true },
      ],
      recommended: [
        { id: "MAIN_COLOR", name: "Color principal", type: "list", values: ["Negro", "Blanco"] },
        { id: "IS_WIRELESS", name: "Es inalámbrico", type: "boolean" },
        { id: "BATTERY", name: "Duración de la batería", type: "number_unit", units: ["h"] },
      ],
    });
  });

  test("leaves out attributes hidden for the condition sold", () => {
    expect(sellerAttributes(attrs, "used").required.map((a) => a.id)).toEqual(["BRAND", "MODEL"]);
  });
});

const product = (id: string, price: number, extra: Partial<Product> = {}): Product => ({
  id,
  title: `Audífonos ${id}`,
  price,
  condition: "new",
  category: "MCO3697",
  url: `https://articulo.mercadolibre.com.co/${id}`,
  ...extra,
});

describe("marketSummary", () => {
  test("prices, catalog products and best sellers come from listings in the category only", () => {
    const products = [
      product("MCO1", 100_000, { sold: 50, shipping: "Envío gratis" }),
      product("MCO2", 200_000, { catalogProductId: "MCO900", purchaseOptions: "4 opciones de compra", sold: 500 }),
      product("MCO3", 300_000),
      product("MCO4", 400_000, { catalogProductId: "MCO900", shipping: "Llega gratis mañana" }),
      product("MCO5", 15_000, { category: "MCO5072", sold: 9000 }),
      product("MCO6", 99, { currency: "USD" }),
    ];
    expect(marketSummary(products, "MCO3697", "https://listado…")).toEqual({
      url: "https://listado…",
      compared: 4,
      prices: { min: 100_000, p25: 100_000, median: 200_000, p75: 300_000, max: 400_000 },
      freeShipping: 2,
      catalogProducts: [{ id: "MCO900", title: "Audífonos MCO2", price: 200_000, purchaseOptions: "4 opciones de compra" }],
      bestSellers: [
        { title: "Audífonos MCO2", price: 200_000, sold: 500, url: "https://articulo.mercadolibre.com.co/MCO2" },
        { title: "Audífonos MCO1", price: 100_000, sold: 50, url: "https://articulo.mercadolibre.com.co/MCO1" },
      ],
    });
  });

  test("no comparables gives no price range", () => {
    expect(marketSummary([product("MCO5", 15_000, { category: "MCO5072" })], "MCO3697", "u")).toMatchObject({ compared: 0, prices: undefined });
  });
});
