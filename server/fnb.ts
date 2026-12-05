import { roundMoney } from './accounting';

export type IngredientRole = 'MAIN' | 'SUPPORTING' | 'PACKAGING';
export type IngredientSourceType = 'INVENTORY' | 'MANUAL';

export interface FnbRecipeLineInput {
  ingredientRole: IngredientRole;
  sourceType: IngredientSourceType;
  productId?: number | null;
  itemName: string;
  stockUnit: string;
  usageQty: number;
  usageUnit: string;
  conversionRate: number;
  unitStockCost: number;
  stockAvailable?: number;
}

export interface FnbRecipeLineComputed extends FnbRecipeLineInput {
  stockDeductPerBatch: number;
  lineCost: number;
  servingsPossible: number | null;
}

export interface FnbRecipeCostSummary {
  yieldQty: number;
  laborCost: number;
  overheadCost: number;
  targetFoodCostPct: number;
  currentSellPrice: number;
  mainCost: number;
  supportingCost: number;
  packagingCost: number;
  ingredientsCost: number;
  totalBatchCost: number;
  hppPerUnit: number;
  suggestedSellPrice: number;
  actualFoodCostPct: number;
  grossMarginAmount: number;
  grossMarginPct: number;
  maxServingsFromStock: number | null;
  lines: FnbRecipeLineComputed[];
}

export function roundQty4(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
}

export function inferRecipeUnitDefaults(
  productName: string,
  stockUnit: string,
): { usageUnit: string; conversionRate: number } {
  const lower = (productName || '').toLowerCase();
  const unitUpper = (stockUnit || '').toUpperCase().trim();

  const mlMatch = lower.match(/(\d+(?:\.\d+)?)\s*ml\b/);
  if (mlMatch) {
    return { usageUnit: 'ml', conversionRate: Number(mlMatch[1]) || 1 };
  }
  const gMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:gr|gram|g)\b/);
  if (gMatch) {
    return { usageUnit: 'gram', conversionRate: Number(gMatch[1]) || 1 };
  }
  const kgMatch = lower.match(/(\d+(?:\.\d+)?)\s*kg\b/);
  if (kgMatch) {
    return { usageUnit: 'gram', conversionRate: (Number(kgMatch[1]) || 1) * 1000 };
  }
  const pcsMatch = lower.match(/(\d+)\s*pcs\b/);
  if (pcsMatch) {
    return { usageUnit: 'pcs', conversionRate: Number(pcsMatch[1]) || 1 };
  }

  if (unitUpper === 'KG') return { usageUnit: 'gram', conversionRate: 1000 };
  if (unitUpper === 'L' || unitUpper === 'LITER' || unitUpper === 'LTR') {
    return { usageUnit: 'ml', conversionRate: 1000 };
  }

  return { usageUnit: stockUnit || 'unit', conversionRate: 1 };
}

export function computeFnbRecipeCost(params: {
  yieldQty: number;
  laborCost: number;
  overheadCost: number;
  targetFoodCostPct: number;
  currentSellPrice: number;
  lines: FnbRecipeLineInput[];
}): FnbRecipeCostSummary {
  const yieldQty = Math.max(0.01, Number(params.yieldQty) || 1);
  const laborCost = Math.max(0, roundMoney(Number(params.laborCost) || 0));
  const overheadCost = Math.max(0, roundMoney(Number(params.overheadCost) || 0));
  const targetFoodCostPct = Math.min(95, Math.max(1, Number(params.targetFoodCostPct) || 30));
  const currentSellPrice = Math.max(0, roundMoney(Number(params.currentSellPrice) || 0));

  let mainCost = 0;
  let supportingCost = 0;
  let packagingCost = 0;
  let maxServingsFromStock: number | null = null;

  const computedLines: FnbRecipeLineComputed[] = (params.lines || []).map((line) => {
    const usageQty = Math.max(0, Number(line.usageQty) || 0);
    const conversionRate = Math.max(0.0001, Number(line.conversionRate) || 1);
    const unitStockCost = Math.max(0, Number(line.unitStockCost) || 0);
    const stockDeductPerBatch = roundQty4(usageQty / conversionRate);
    const lineCost = roundMoney(stockDeductPerBatch * unitStockCost);

    if (line.ingredientRole === 'MAIN') {
      mainCost = roundMoney(mainCost + lineCost);
    } else if (line.ingredientRole === 'SUPPORTING') {
      supportingCost = roundMoney(supportingCost + lineCost);
    } else {
      packagingCost = roundMoney(packagingCost + lineCost);
    }

    let servingsPossible: number | null = null;
    if (line.sourceType === 'INVENTORY' && line.stockAvailable !== undefined && stockDeductPerBatch > 0) {
      servingsPossible = Math.max(
        0,
        Math.floor(((Math.max(0, Number(line.stockAvailable) || 0) * yieldQty) / stockDeductPerBatch) + 1e-9),
      );
      if (maxServingsFromStock === null || servingsPossible < maxServingsFromStock) {
        maxServingsFromStock = servingsPossible;
      }
    }

    return {
      ...line,
      usageQty,
      conversionRate,
      unitStockCost,
      stockDeductPerBatch,
      lineCost,
      servingsPossible,
    };
  });

  const ingredientsCost = roundMoney(mainCost + supportingCost + packagingCost);
  const totalBatchCost = roundMoney(ingredientsCost + laborCost + overheadCost);
  const hppPerUnit = roundMoney(totalBatchCost / yieldQty);
  const suggestedSellPrice = roundMoney(hppPerUnit / (targetFoodCostPct / 100));
  const actualFoodCostPct = currentSellPrice > 0 ? roundMoney((hppPerUnit / currentSellPrice) * 100) : 0;
  const grossMarginAmount = roundMoney(currentSellPrice - hppPerUnit);
  const grossMarginPct = currentSellPrice > 0 ? roundMoney((grossMarginAmount / currentSellPrice) * 100) : 0;

  return {
    yieldQty,
    laborCost,
    overheadCost,
    targetFoodCostPct,
    currentSellPrice,
    mainCost,
    supportingCost,
    packagingCost,
    ingredientsCost,
    totalBatchCost,
    hppPerUnit,
    suggestedSellPrice,
    actualFoodCostPct,
    grossMarginAmount,
    grossMarginPct,
    maxServingsFromStock,
    lines: computedLines,
  };
}

export interface OrderRecipeDeductionInput {
  orderQty: number;
  yieldQty: number;
  ingredients: Array<{
    productId: number;
    usageQty: number;
    conversionRate: number;
  }>;
}

export function computeIngredientDeductions(
  orderRecipes: OrderRecipeDeductionInput[],
): Array<{ productId: number; deductQty: number }> {
  const byProduct = new Map<number, number>();
  for (const item of orderRecipes) {
    const orderQty = Math.max(0, Number(item.orderQty) || 0);
    const yieldQty = Math.max(0.01, Number(item.yieldQty) || 1);
    if (orderQty <= 0) continue;

    for (const ing of item.ingredients) {
      const conv = Math.max(0.0001, Number(ing.conversionRate) || 1);
      const qty = roundQty4((orderQty / yieldQty) * (Math.max(0, Number(ing.usageQty) || 0) / conv));
      if (qty <= 0) continue;
      byProduct.set(ing.productId, roundQty4((byProduct.get(ing.productId) || 0) + qty));
    }
  }

  return Array.from(byProduct.entries()).map(([productId, deductQty]) => ({
    productId,
    deductQty,
  }));
}
