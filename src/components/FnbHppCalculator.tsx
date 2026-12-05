import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Plus,
  Trash2,
  PackageCheck,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { apiFetch, formatIDR } from '../utils/format';

export type IngredientRole = 'MAIN' | 'SUPPORTING' | 'PACKAGING';
export type IngredientSourceType = 'INVENTORY' | 'MANUAL';

export interface FnbInventoryItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  avg_cost: number;
  sell_price: number;
  is_service: number;
  qty_on_hand: number;
  suggestedUsageUnit: string;
  suggestedConversionRate: number;
}

export interface FnbRecipeItemRow {
  id: number;
  recipe_id: number;
  ingredient_role: IngredientRole;
  source_type: IngredientSourceType;
  product_id: number | null;
  item_name: string;
  stock_unit: string;
  usage_qty: number;
  usage_unit: string;
  conversion_rate: number;
  unit_stock_cost: number;
  line_cost: number;
  live_avg_cost: number | null;
  live_stock_unit: string | null;
  live_stock_qty: number;
  live_line_cost: number;
  servings_possible: number | null;
}

export interface FnbRecipe {
  id: number;
  company_id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  current_sell_price: number;
  product_unit: string;
  yield_qty: number;
  labor_cost: number;
  overhead_cost: number;
  target_food_cost_pct: number;
  total_hpp: number;
  hpp_per_unit: number;
  live_hpp_per_unit: number;
  max_servings_from_stock: number | null;
  main_cost: number;
  supporting_cost: number;
  packaging_cost: number;
  notes: string;
  items: FnbRecipeItemRow[];
}

export interface FnbMenuItemBasic {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  avg_cost: number;
  sell_price: number;
  is_service: number;
  qty_on_hand: number;
  has_recipe?: boolean;
  recipe_hpp?: number | null;
  max_servings_from_stock?: number | null;
}

interface DraftLine {
  ingredientRole: IngredientRole;
  sourceType: IngredientSourceType;
  productId: number;
  itemName: string;
  usageQty: string;
  usageUnit: string;
  conversionRate: string;
  manualUnitCost: string;
}

interface FnbHppCalculatorProps {
  companyId: number;
  menuItems: FnbMenuItemBasic[];
  inventoryItems: FnbInventoryItem[];
  recipes: FnbRecipe[];
  selectedMenuId: number;
  onSelectMenuId: (id: number) => void;
  onSaved: (message: string) => Promise<void>;
  onError: (message: string) => void;
}

const ROLE_LABELS: Record<IngredientRole, string> = {
  MAIN: 'Bahan Baku Utama',
  SUPPORTING: 'Bahan Pendukung & Bumbu',
  PACKAGING: 'Kemasan & Perlengkapan',
};

export const FnbHppCalculator: React.FC<FnbHppCalculatorProps> = ({
  companyId,
  menuItems,
  inventoryItems,
  recipes,
  selectedMenuId,
  onSelectMenuId,
  onSaved,
  onError,
}) => {
  const [yieldQty, setYieldQty] = useState('1');
  const [laborCost, setLaborCost] = useState('0');
  const [overheadCost, setOverheadCost] = useState('500');
  const [targetFoodCostPct, setTargetFoodCostPct] = useState('30');
  const [notes, setNotes] = useState('');
  const [updateSellPrice, setUpdateSellPrice] = useState(false);
  const [newSellPrice, setNewSellPrice] = useState('0');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelRecipeId, setConfirmDelRecipeId] = useState<number | null>(null);

  const inventoryMap = useMemo(
    () => new Map(inventoryItems.map((it) => [it.id, it])),
    [inventoryItems],
  );

  const selectedMenu = useMemo(
    () => menuItems.find((m) => m.id === selectedMenuId) || menuItems[0] || null,
    [menuItems, selectedMenuId],
  );

  // Sync editor whenever selected menu or saved recipes change
  useEffect(() => {
    if (!selectedMenu) return;
    const existing = recipes.find((r) => r.product_id === selectedMenu.id);
    setNewSellPrice(String(selectedMenu.sell_price || 0));
    setUpdateSellPrice(false);

    if (existing) {
      setYieldQty(String(existing.yield_qty));
      setLaborCost(String(existing.labor_cost));
      setOverheadCost(String(existing.overhead_cost));
      setTargetFoodCostPct(String(existing.target_food_cost_pct));
      setNotes(existing.notes || '');
      setLines(
        existing.items.map((it) => ({
          ingredientRole: it.ingredient_role,
          sourceType: it.source_type,
          productId: it.product_id || (inventoryItems[0]?.id ?? 0),
          itemName: it.item_name,
          usageQty: String(it.usage_qty),
          usageUnit: it.usage_unit,
          conversionRate: String(it.conversion_rate),
          manualUnitCost: String(it.unit_stock_cost),
        })),
      );
    } else {
      const defIng = inventoryItems.find((it) => it.id !== selectedMenu.id) || inventoryItems[0];
      setYieldQty('1');
      setLaborCost('0');
      setOverheadCost('500');
      setTargetFoodCostPct('30');
      setNotes('');
      setLines(
        defIng
          ? [
              {
                ingredientRole: 'MAIN',
                sourceType: 'INVENTORY',
                productId: defIng.id,
                itemName: defIng.name,
                usageQty: '1',
                usageUnit: defIng.suggestedUsageUnit || defIng.unit,
                conversionRate: String(defIng.suggestedConversionRate || 1),
                manualUnitCost: '0',
              },
            ]
          : [],
      );
    }
  }, [selectedMenu?.id, recipes]);

  const addLine = (role: IngredientRole) => {
    const candidate =
      role === 'PACKAGING'
        ? inventoryItems.find((i) => i.category.toLowerCase().includes('pack')) || inventoryItems[0]
        : role === 'SUPPORTING'
          ? inventoryItems.find((i) => i.category.toLowerCase().includes('ingred')) || inventoryItems[0]
          : inventoryItems.find((i) => i.id !== selectedMenu?.id) || inventoryItems[0];

    setLines((prev) => [
      ...prev,
      candidate
        ? {
            ingredientRole: role,
            sourceType: 'INVENTORY',
            productId: candidate.id,
            itemName: candidate.name,
            usageQty: role === 'PACKAGING' ? '1' : '10',
            usageUnit: candidate.suggestedUsageUnit || candidate.unit,
            conversionRate: String(candidate.suggestedConversionRate || 1),
            manualUnitCost: '0',
          }
        : {
            ingredientRole: role,
            sourceType: 'MANUAL',
            productId: 0,
            itemName: '',
            usageQty: '1',
            usageUnit: 'porsi',
            conversionRate: '1',
            manualUnitCost: '500',
          },
    ]);
  };

  const handleInventoryPick = (idx: number, productId: number) => {
    const prod = inventoryMap.get(productId);
    setLines((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              productId,
              itemName: prod?.name || row.itemName,
              usageUnit: prod?.suggestedUsageUnit || prod?.unit || row.usageUnit,
              conversionRate: String(prod?.suggestedConversionRate || 1),
            }
          : row,
      ),
    );
  };

  // Live HPP Calculation (mirrors server/fnb.ts)
  const calc = useMemo(() => {
    const safeYield = Math.max(0.01, Number(yieldQty) || 1);
    const safeLabor = Math.max(0, Number(laborCost) || 0);
    const safeOverhead = Math.max(0, Number(overheadCost) || 0);
    const safeTargetFc = Math.min(95, Math.max(1, Number(targetFoodCostPct) || 30));
    const activeSellPrice = updateSellPrice
      ? Math.max(0, Number(newSellPrice) || 0)
      : selectedMenu?.sell_price || 0;

    let mainCost = 0;
    let supportingCost = 0;
    let packagingCost = 0;
    let maxServings: number | null = null;

    const computedRows = lines.map((l) => {
      const qty = Math.max(0, Number(l.usageQty) || 0);
      const conv = l.sourceType === 'INVENTORY' ? Math.max(0.0001, Number(l.conversionRate) || 1) : 1;
      const prod = l.sourceType === 'INVENTORY' ? inventoryMap.get(l.productId) : undefined;
      const unitCost = l.sourceType === 'INVENTORY' ? prod?.avg_cost || 0 : Math.max(0, Number(l.manualUnitCost) || 0);
      const stockDeduct = qty / conv;
      const lineCost = Math.round(stockDeduct * unitCost * 100) / 100;

      if (l.ingredientRole === 'MAIN') mainCost += lineCost;
      else if (l.ingredientRole === 'SUPPORTING') supportingCost += lineCost;
      else packagingCost += lineCost;

      let servingsPossible: number | null = null;
      if (l.sourceType === 'INVENTORY' && prod && stockDeduct > 0) {
        servingsPossible = Math.max(0, Math.floor((Math.max(0, prod.qty_on_hand) * safeYield) / stockDeduct + 1e-9));
        if (maxServings === null || servingsPossible < maxServings) {
          maxServings = servingsPossible;
        }
      }

      return {
        lineCost,
        stockDeduct,
        servingsPossible,
        stockQty: prod?.qty_on_hand ?? 0,
        stockUnit: prod?.unit ?? '',
        unitCost,
      };
    });

    const ingredientsCost = mainCost + supportingCost + packagingCost;
    const totalBatchCost = ingredientsCost + safeLabor + safeOverhead;
    const hppPerUnit = Math.round((totalBatchCost / safeYield) * 100) / 100;
    const suggestedSellPrice = Math.round((hppPerUnit / (safeTargetFc / 100)) * 100) / 100;
    const actualFoodCostPct = activeSellPrice > 0 ? Math.round((hppPerUnit / activeSellPrice) * 1000) / 10 : 0;
    const grossMarginAmount = activeSellPrice - hppPerUnit;
    const grossMarginPct = activeSellPrice > 0 ? Math.round((grossMarginAmount / activeSellPrice) * 1000) / 10 : 0;

    return {
      mainCost,
      supportingCost,
      packagingCost,
      ingredientsCost,
      totalBatchCost,
      hppPerUnit,
      suggestedSellPrice,
      activeSellPrice,
      actualFoodCostPct,
      grossMarginAmount,
      grossMarginPct,
      maxServings,
      computedRows,
    };
  }, [lines, yieldQty, laborCost, overheadCost, targetFoodCostPct, updateSellPrice, newSellPrice, selectedMenu, inventoryMap]);

  const handleSaveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMenu) return;
    if (lines.length === 0) {
      onError('Tambahkan minimal 1 bahan baku, pendukung, atau kemasan.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ menuName: string; hppPerUnit: number }>('/api/fnb/recipes', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          productId: selectedMenu.id,
          yieldQty: Number(yieldQty) || 1,
          laborCost: Number(laborCost) || 0,
          overheadCost: Number(overheadCost) || 0,
          targetFoodCostPct: Number(targetFoodCostPct) || 30,
          notes,
          updateSellPrice,
          newSellPrice: Number(newSellPrice) || selectedMenu.sell_price,
          items: lines.map((l) => ({
            ingredientRole: l.ingredientRole,
            sourceType: l.sourceType,
            productId: l.sourceType === 'INVENTORY' ? l.productId : null,
            itemName: l.itemName,
            usageQty: Number(l.usageQty) || 0,
            usageUnit: l.usageUnit,
            conversionRate: Number(l.conversionRate) || 1,
            unitStockCost: Number(l.manualUnitCost) || 0,
          })),
        }),
      });
      await onSaved(
        `Komposisi resep & HPP ${res.menuName} (${formatIDR(res.hppPerUnit)}/porsi) tersimpan & disinkronkan ke katalog + persediaan.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyimpan komposisi resep & HPP.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecipe = async (rec: FnbRecipe) => {
    try {
      await apiFetch(`/api/fnb/recipes/${rec.id}`, { method: 'DELETE' });
      setConfirmDelRecipeId(null);
      await onSaved(`Resep HPP untuk ${rec.product_name} berhasil dihapus.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menghapus resep.');
    }
  };

  if (!selectedMenu) {
    return (
      <div className="p-8 text-center text-xs text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        Tambahkan menu F&amp;B terlebih dahulu untuk menyusun komposisi bahan dan HPP.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSaveRecipe} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Recipe & Ingredient Composition */}
        <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>Kalkulator HPP &amp; Komposisi Bahan Terhubung Persediaan</span>
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Susun bahan baku utama, bahan pendukung/bumbu, dan kemasan. Stok gudang otomatis terpotong saat tagihan lunas.
              </p>
            </div>
            <div className="min-w-[240px]">
              <label htmlFor="hpp-menu-select" className="block text-[10px] font-medium text-slate-500 mb-0.5">
                Pilih Menu F&amp;B
              </label>
              <select
                id="hpp-menu-select"
                value={selectedMenu.id}
                onChange={(e) => onSelectMenuId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {menuItems.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.sku} · {m.name} ({formatIDR(m.sell_price)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Add Buttons per Role */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Komposisi Bahan &amp; Pendukung ({lines.length} Item)
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => addLine('MAIN')}
                className="px-2.5 py-1 rounded-md border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-[11px] font-medium hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Bahan Utama
              </button>
              <button
                type="button"
                onClick={() => addLine('SUPPORTING')}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Bahan Pendukung
              </button>
              <button
                type="button"
                onClick={() => addLine('PACKAGING')}
                className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px] font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Kemasan / Packaging
              </button>
            </div>
          </div>

          {/* Ingredient Lines */}
          <div className="space-y-2.5">
            {lines.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Klik tombol di atas untuk menambahkan bahan baku, bahan pendukung, atau kemasan.
              </div>
            ) : (
              lines.map((line, idx) => {
                const rowCalc = calc.computedRows[idx];
                const isLowStock =
                  line.sourceType === 'INVENTORY' &&
                  rowCalc?.servingsPossible !== null &&
                  rowCalc.servingsPossible < 10;

                return (
                  <div
                    key={idx}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      {/* Role */}
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Kelompok</label>
                        <select
                          aria-label={`Kelompok bahan baris ${idx + 1}`}
                          value={line.ingredientRole}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, ingredientRole: e.target.value as IngredientRole } : r,
                              ),
                            )
                          }
                          className="w-full px-2 py-1.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="MAIN">Bahan Utama</option>
                          <option value="SUPPORTING">Bahan Pendukung</option>
                          <option value="PACKAGING">Kemasan / Saji</option>
                        </select>
                      </div>

                      {/* Source Toggle */}
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Sumber</label>
                        <select
                          aria-label={`Sumber bahan baris ${idx + 1}`}
                          value={line.sourceType}
                          onChange={(e) => {
                            const nextSrc = e.target.value as IngredientSourceType;
                            const defProd = inventoryItems[0];
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === idx
                                  ? {
                                      ...r,
                                      sourceType: nextSrc,
                                      productId: nextSrc === 'INVENTORY' ? r.productId || defProd?.id || 0 : 0,
                                      itemName: nextSrc === 'INVENTORY' ? defProd?.name || r.itemName : '',
                                      conversionRate:
                                        nextSrc === 'INVENTORY'
                                          ? String(defProd?.suggestedConversionRate || 1)
                                          : '1',
                                    }
                                  : r,
                              ),
                            );
                          }}
                          className="w-full px-2 py-1.5 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="INVENTORY">Stok Gudang</option>
                          <option value="MANUAL">Non-Stok</option>
                        </select>
                      </div>

                      {/* Item Picker or Manual Name */}
                      <div className="sm:col-span-6">
                        <label className="block text-[10px] text-slate-500 mb-0.5">
                          {line.sourceType === 'INVENTORY' ? 'Item Persediaan (Otomatis HPP & Stok)' : 'Nama Bahan / Biaya Non-Stok'}
                        </label>
                        {line.sourceType === 'INVENTORY' ? (
                          <select
                            aria-label={`Item persediaan baris ${idx + 1}`}
                            value={line.productId}
                            onChange={(e) => handleInventoryPick(idx, Number(e.target.value))}
                            className="w-full px-2 py-1.5 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            {inventoryItems.map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {inv.sku} · {inv.name} | Stok: {inv.qty_on_hand} {inv.unit} ({formatIDR(inv.avg_cost)}/{inv.unit})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            required
                            placeholder="Contoh: Es Batu Kristal / Tusuk Sate"
                            aria-label={`Nama komponen non-stok baris ${idx + 1}`}
                            value={line.itemName}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, itemName: e.target.value } : r)),
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        )}
                      </div>

                      <div className="sm:col-span-1 flex justify-end pt-3">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Hapus komponen baris ${idx + 1}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Quantity, Unit, Conversion, Line HPP */}
                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end pt-1">
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Takaran Pakai</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          aria-label={`Takaran baris ${idx + 1}`}
                          value={line.usageQty}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, usageQty: e.target.value } : r)),
                            )
                          }
                          className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">Satuan Pakai</label>
                        <input
                          required
                          aria-label={`Satuan pakai baris ${idx + 1}`}
                          value={line.usageUnit}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, usageUnit: e.target.value } : r)),
                            )
                          }
                          className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </div>

                      {line.sourceType === 'INVENTORY' ? (
                        <div className="sm:col-span-4">
                          <label className="block text-[10px] text-slate-500 mb-0.5">
                            Isi per 1 {rowCalc?.stockUnit || 'Satuan Stok'}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            aria-label={`Konversi stok baris ${idx + 1}`}
                            value={line.conversionRate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, conversionRate: e.target.value } : r)),
                              )
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                      ) : (
                        <div className="sm:col-span-4">
                          <label className="block text-[10px] text-slate-500 mb-0.5">Harga per Satuan (Rp)</label>
                          <input
                            type="number"
                            min="0"
                            required
                            aria-label={`Biaya satuan manual baris ${idx + 1}`}
                            value={line.manualUnitCost}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, manualUnitCost: e.target.value } : r)),
                              )
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                      )}

                      <div className="col-span-2 sm:col-span-4 flex items-center justify-between sm:justify-end gap-3 text-right">
                        {line.sourceType === 'INVENTORY' && rowCalc?.servingsPossible !== null && (
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              rowCalc.servingsPossible === 0
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : isLowStock
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300'
                            }`}
                          >
                            Cukup ±{rowCalc.servingsPossible} porsi
                          </span>
                        )}
                        <div>
                          <p className="text-[10px] text-slate-400">Biaya Bahan</p>
                          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {formatIDR(rowCalc?.lineCost || 0)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Batch Yield, Labor, Overhead */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label htmlFor="hpp-yield" className="block text-[11px] font-medium mb-1">
                Hasil Porsi / Batch (Yield)
              </label>
              <input
                id="hpp-yield"
                type="number"
                step="0.5"
                min="0.5"
                value={yieldQty}
                onChange={(e) => setYieldQty(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="hpp-labor" className="block text-[11px] font-medium mb-1">
                Tenaga Kerja Dapur / Batch (Rp)
              </label>
              <input
                id="hpp-labor"
                type="number"
                min="0"
                value={laborCost}
                onChange={(e) => setLaborCost(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="hpp-overhead" className="block text-[11px] font-medium mb-1">
                Gas, Listrik &amp; Overhead / Batch (Rp)
              </label>
              <input
                id="hpp-overhead"
                type="number"
                min="0"
                value={overheadCost}
                onChange={(e) => setOverheadCost(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label htmlFor="hpp-notes" className="block text-[11px] font-medium mb-1">
              Catatan SOP Takaran / Penyajian
            </label>
            <input
              id="hpp-notes"
              placeholder="Contoh: Double shot espresso 18g, sirup 25ml, es 120g, sajikan di cup 12oz"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
        </div>

        {/* Right: HPP Breakdown, Pricing Simulator & Inventory Link */}
        <div className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 h-fit">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-2">
            Ringkasan HPP &amp; Margin Menu
          </h3>

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>{ROLE_LABELS.MAIN}</span>
              <span className="font-mono">{formatIDR(calc.mainCost)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>{ROLE_LABELS.SUPPORTING}</span>
              <span className="font-mono">{formatIDR(calc.supportingCost)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>{ROLE_LABELS.PACKAGING}</span>
              <span className="font-mono">{formatIDR(calc.packagingCost)}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Tenaga Kerja &amp; Overhead</span>
              <span className="font-mono">{formatIDR((Number(laborCost) || 0) + (Number(overheadCost) || 0))}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-medium">
              <span>Total Biaya / Batch ({yieldQty} porsi)</span>
              <span className="font-mono">{formatIDR(calc.totalBatchCost)}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900">
            <p className="text-[11px] font-medium text-teal-800 dark:text-teal-300">HPP Akhir per Porsi</p>
            <p
              data-testid="hpp-per-unit-value"
              className="font-display text-2xl font-bold font-mono tabular-nums text-teal-800 dark:text-teal-300 mt-0.5"
            >
              {formatIDR(calc.hppPerUnit)}
            </p>
          </div>

          {/* Pricing & Target Food Cost Simulator */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2 items-end">
              <div>
                <label htmlFor="hpp-target-fc" className="block text-[10px] font-medium text-slate-500 mb-1">
                  Target Food Cost (%)
                </label>
                <input
                  id="hpp-target-fc"
                  type="number"
                  min="5"
                  max="90"
                  value={targetFoodCostPct}
                  onChange={(e) => setTargetFoodCostPct(e.target.value)}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="text-right">
                <p className="text-[10px] text-slate-500">Saran Harga Jual Ideal</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">
                  {formatIDR(calc.suggestedSellPrice)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setUpdateSellPrice(true);
                setNewSellPrice(String(Math.ceil(calc.suggestedSellPrice / 500) * 500));
              }}
              className="w-full py-1.5 rounded-md border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-[11px] font-medium hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              <span>Terapkan Saran Harga (Pembulatan Rp 500)</span>
            </button>

            <label className="flex items-center gap-2 text-[11px] pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={updateSellPrice}
                onChange={(e) => setUpdateSellPrice(e.target.checked)}
              />
              <span>Sekaligus perbarui harga jual menu</span>
            </label>

            {updateSellPrice ? (
              <div>
                <label htmlFor="hpp-sell-price" className="block text-[10px] text-slate-500 mb-0.5">
                  Harga Jual Menu Baru (Rp)
                </label>
                <input
                  id="hpp-sell-price"
                  type="number"
                  min="1"
                  value={newSellPrice}
                  onChange={(e) => setNewSellPrice(e.target.value)}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            ) : (
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span>Harga Jual Aktif</span>
                <span className="font-mono font-semibold">{formatIDR(calc.activeSellPrice)}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-[10px] text-slate-500">Food Cost Aktual</p>
                <p
                  className={`font-mono font-bold ${
                    calc.actualFoodCostPct > Number(targetFoodCostPct || 35)
                      ? 'text-amber-600'
                      : 'text-teal-700 dark:text-teal-400'
                  }`}
                >
                  {calc.actualFoodCostPct}%
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] text-slate-500">Margin Kotor / Porsi</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">
                  {formatIDR(calc.grossMarginAmount)} ({calc.grossMarginPct}%)
                </p>
              </div>
            </div>
          </div>

          {/* Inventory Capacity Indicator */}
          <div
            className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
              calc.maxServings === 0
                ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
                : calc.maxServings !== null && calc.maxServings < 10
                  ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
            }`}
          >
            {calc.maxServings !== null && calc.maxServings < 10 ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <PackageCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-600" />
            )}
            <div>
              <p className="font-semibold">Kesiapan Persediaan Gudang</p>
              <p className="text-[11px] mt-0.5">
                {calc.maxServings === null
                  ? 'Belum ada komponen stok gudang tertaut.'
                  : calc.maxServings === 0
                    ? 'Salah satu bahan stok gudang kosong (0 porsi tersedia).'
                    : `Stok bahan saat ini cukup untuk memproduksi ±${calc.maxServings} porsi.`}
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Komposisi & Sinkron HPP'}</span>
          </button>
        </div>
      </form>

      {/* Saved Recipes Overview */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <h3 className="font-display text-sm font-semibold mb-3 text-slate-900 dark:text-white">
          Daftar Resep HPP Menu Tersimpan ({recipes.length})
        </h3>
        {recipes.length === 0 ? (
          <p className="text-xs text-slate-400">Belum ada resep tersimpan.</p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2 pr-3 font-medium">Menu</th>
                <th className="py-2 pr-3 font-medium">Komposisi Bahan</th>
                <th className="py-2 pr-3 font-medium text-right">HPP Live / Porsi</th>
                <th className="py-2 pr-3 font-medium text-right">Harga Jual</th>
                <th className="py-2 pr-3 font-medium text-right">Kapasitas Stok</th>
                <th className="py-2 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {recipes.map((r) => {
                const isConfirm = confirmDelRecipeId === r.id;
                return (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-slate-900 dark:text-white">{r.product_name}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {r.product_sku} · Yield {r.yield_qty} {r.product_unit}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-slate-600 dark:text-slate-300">
                      {r.items.map((it) => `${it.item_name} (${it.usage_qty} ${it.usage_unit})`).join(', ')}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono font-semibold text-teal-700 dark:text-teal-400">
                      {formatIDR(r.live_hpp_per_unit)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">{formatIDR(r.current_sell_price)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {r.max_servings_from_stock !== null ? `${r.max_servings_from_stock} porsi` : 'Non-Stok'}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectMenuId(r.product_id)}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Edit Resep
                        </button>
                        {!isConfirm ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDelRecipeId(r.id)}
                            className="px-2 py-1 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 text-[11px]"
                          >
                            Hapus
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteRecipe(r)}
                              className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold"
                            >
                              Konfirmasi
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelRecipeId(null)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px]"
                            >
                              Batal
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
