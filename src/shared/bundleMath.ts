/**
 * The BUNDLE money split — the pure model both processes share.
 *
 * Phase 6, M6.D. A product GROUP is a bundle: one barcode, several products
 * inside it. When the bundle is sold, the stock comes off each component, but
 * the customer paid ONE price for the whole bundle.
 *
 * So the bundle's money has to be split across the components without losing a
 * paisa. This module owns that split, and the rule it pins is simple:
 *
 *   THE COMPONENTS' MONEY ADDS UP TO THE BUNDLE'S MONEY. EXACTLY.
 *
 * The split is by COST: a component that costs more of the bundle's money gets
 * more of the bundle's price. When every component is free (all the costs are
 * zero) the money is split equally between the components instead.
 *
 * The rounding is closed: the last component takes the remainder, so the sum
 * of the rounded numbers is the rounded bundle money — not "nearly" it.
 */

export interface BundleComponent {
  product_id: number;
  /** How many of this component ONE bundle holds (2 = two bottles in a pack). */
  qty: number;
  /** The component's own cost price — it decides the split. */
  cost_price: number;
}

export interface BundleAllocationLine {
  product_id: number;
  /** The component's quantity for this bill (bundle qty x the component's qty). */
  qty: number;
  /** The component's price for ONE unit of itself. */
  price: number;
  /** The bundle's discount, split the same way as the price. */
  line_discount: number;
  /** The bundle's tax rate (the same for every component). */
  tax_rate: number;
}

/** Round to 4 decimals without the float dust (money is kept to 2 by the UI). */
export function money4(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

export class BundleError extends Error {}

/**
 * Split a bundle line into its component lines.
 *
 * @param bundleQty   how many bundles were sold
 * @param unitPrice   the price of ONE bundle
 * @param lineDiscount the discount on the bundle line (a total, not a rate)
 * @param taxRate     the bundle line's tax rate (a percentage)
 * @param components  the group's components
 */
export function allocateBundleMoney(
  bundleQty: number,
  unitPrice: number,
  lineDiscount: number,
  taxRate: number,
  components: BundleComponent[]
): BundleAllocationLine[] {
  const qty = Number(bundleQty);
  const price = Number(unitPrice);
  const discount = Number(lineDiscount) || 0;
  const tax = Number(taxRate) || 0;

  if (!Number.isFinite(qty) || qty <= 0) {
    throw new BundleError('A bundle needs a quantity greater than zero.');
  }
  if (!Number.isFinite(price) || price < 0) {
    throw new BundleError('A bundle needs a valid price.');
  }
  if (!Array.isArray(components) || components.length === 0) {
    throw new BundleError('This bundle has no products in it yet.');
  }
  for (const c of components) {
    if (!Number.isFinite(Number(c.qty)) || Number(c.qty) <= 0) {
      throw new BundleError('Every product in a bundle needs a quantity greater than zero.');
    }
  }

  const gross = money4(qty * price);
  const costOf = (c: BundleComponent) => (Number.isFinite(Number(c.cost_price)) ? Number(c.cost_price) : 0);
  const sumCost = components.reduce((s, c) => s + costOf(c), 0);

  // The money each component carries. The shares are kept at FULL precision
  // here (only the LAST one is closed to the remainder): rounding every share
  // to 4 decimals first makes `price x qty` drift (500 -> 500.0001), and the
  // sale then reports a 1-paisa unpaid balance. The sale path rounds each
  // line total to money when it writes the bill.
  const grossEach = components.map((c) => {
    if (sumCost > 0) return gross * (costOf(c) / sumCost);
    // Every component is free -> split the money by the component's quantity.
    const totalQty = components.reduce((s, x) => s + Number(x.qty), 0);
    return (gross * Number(c.qty)) / (totalQty || 1);
  });

  // Close the rounding: the last component takes the remainder.
  const grossSoFar = grossEach.slice(0, -1).reduce((s, v) => s + v, 0);
  grossEach[grossEach.length - 1] = gross - grossSoFar;

  // The discount follows the money.
  const discountEach = grossEach.map((g) => (gross > 0 ? money4(discount * (g / gross)) : 0));
  const discountSoFar = discountEach.slice(0, -1).reduce((s, v) => s + v, 0);
  discountEach[discountEach.length - 1] = money4(discount - discountSoFar);

  return components.map((c, i) => {
    const componentQty = money4(qty * Number(c.qty));
    return {
      product_id: c.product_id,
      qty: componentQty,
      price: componentQty > 0 ? grossEach[i] / componentQty : 0,
      line_discount: discountEach[i],
      tax_rate: tax,
    };
  });
}

/**
 * The money the bundle line is worth — the same money the components carry.
 *
 * Used by the cart (the bundle line shows ONE price) and by the sale (the
 * components' money must add up to it).
 */
export function bundleLineMoney(
  bundleQty: number,
  unitPrice: number,
  lineDiscount: number,
  taxRate: number
): { taxable: number; tax: number; total: number } {
  const qty = Number(bundleQty) || 0;
  const price = Number(unitPrice) || 0;
  const discount = Number(lineDiscount) || 0;
  const tax = Number(taxRate) || 0;
  const taxable = money4(Math.max(0, price * qty - discount));
  const taxAmount = money4((taxable * tax) / 100);
  return { taxable, tax: taxAmount, total: money4(taxable + taxAmount) };
}
