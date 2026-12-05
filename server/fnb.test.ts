import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFnbRecipeCost,
  computeIngredientDeductions,
  inferRecipeUnitDefaults,
} from './fnb';

test('inferRecipeUnitDefaults detects ml, gram, kg, and pcs packaging sizes', () => {
  assert.deepEqual(inferRecipeUnitDefaults('Sirup Caramel Salted 750ml', 'BTL'), {
    usageUnit: 'ml',
    conversionRate: 750,
  });
  assert.deepEqual(inferRecipeUnitDefaults('Kopi Arabika Gayo 250g', 'PACK'), {
    usageUnit: 'gram',
    conversionRate: 250,
  });
  assert.deepEqual(inferRecipeUnitDefaults('Paper Cup Double Wall 12oz (50pcs)', 'SLEEVE'), {
    usageUnit: 'pcs',
    conversionRate: 50,
  });
  assert.deepEqual(inferRecipeUnitDefaults('Green Bean Arabika Mentah 1kg', 'KG'), {
    usageUnit: 'gram',
    conversionRate: 1000,
  });
});

test('computeFnbRecipeCost computes MAIN, SUPPORTING, PACKAGING, overhead, HPP/serving, and stock capacity', () => {
  const result = computeFnbRecipeCost({
    yieldQty: 2,
    laborCost: 1000,
    overheadCost: 600,
    targetFoodCostPct: 25,
    currentSellPrice: 28000,
    lines: [
      {
        ingredientRole: 'MAIN',
        sourceType: 'INVENTORY',
        productId: 1,
        itemName: 'Kopi Arabika Gayo 250g',
        stockUnit: 'PACK',
        usageQty: 50, // 50g for 2 servings -> 0.2 PACK -> 0.2 * 65000 = 13000
        usageUnit: 'gram',
        conversionRate: 250,
        unitStockCost: 65000,
        stockAvailable: 10, // 10 / 0.2 * 2 = 100 servings
      },
      {
        ingredientRole: 'SUPPORTING',
        sourceType: 'INVENTORY',
        productId: 5,
        itemName: 'Sirup Caramel Salted 750ml',
        stockUnit: 'BTL',
        usageQty: 60, // 60ml for 2 servings -> 0.08 BTL -> 0.08 * 58000 = 4640
        usageUnit: 'ml',
        conversionRate: 750,
        unitStockCost: 58000,
        stockAvailable: 2, // 2 / 0.08 * 2 = 50 servings (bottleneck!)
      },
      {
        ingredientRole: 'PACKAGING',
        sourceType: 'INVENTORY',
        productId: 7,
        itemName: 'Paper Cup Double Wall 12oz (50pcs)',
        stockUnit: 'SLEEVE',
        usageQty: 2, // 2 pcs for 2 servings -> 0.04 SLEEVE -> 0.04 * 28000 = 1120
        usageUnit: 'pcs',
        conversionRate: 50,
        unitStockCost: 28000,
        stockAvailable: 100, // 5000 servings
      },
    ],
  });

  assert.equal(result.mainCost, 13000);
  assert.equal(result.supportingCost, 4640);
  assert.equal(result.packagingCost, 1120);
  assert.equal(result.ingredientsCost, 18760);
  assert.equal(result.totalBatchCost, 20360);
  assert.equal(result.hppPerUnit, 10180);
  assert.equal(result.suggestedSellPrice, 40720);
  assert.equal(result.maxServingsFromStock, 50);
  assert.equal(result.grossMarginAmount, 17820);
});

test('computeIngredientDeductions aggregates inventory usage across multiple menu items in one F&B order', () => {
  const deductions = computeIngredientDeductions([
    {
      orderQty: 3,
      yieldQty: 1,
      ingredients: [
        { productId: 1, usageQty: 25, conversionRate: 250 }, // 0.3 PACK
        { productId: 7, usageQty: 1, conversionRate: 50 }, // 0.06 SLEEVE
      ],
    },
    {
      orderQty: 2,
      yieldQty: 1,
      ingredients: [
        { productId: 1, usageQty: 25, conversionRate: 250 }, // 0.2 PACK
        { productId: 5, usageQty: 30, conversionRate: 750 }, // 0.08 BTL
      ],
    },
  ]);

  assert.deepEqual(deductions, [
    { productId: 1, deductQty: 0.5 },
    { productId: 7, deductQty: 0.06 },
    { productId: 5, deductQty: 0.08 },
  ]);
});
