import React, { useEffect, useState } from 'react';
import { Plus, ArrowRightLeft, ClipboardCheck, CheckCircle2 } from 'lucide-react';
import type { Product, Warehouse } from '../types/erp';
import { apiFetch, formatIDR, formatNumber } from '../utils/format';

interface InventoryResponse {
  products: Product[];
  warehouses: Warehouse[];
  movements: Array<{
    id: number;
    sku: string;
    product_name: string;
    warehouse_name: string;
    movement_type: string;
    ref_no: string;
    qty_delta: number;
    unit_cost: number;
    balance_after: number;
    created_at: string;
  }>;
}

interface InventoryViewProps {
  companyId: number;
  branchId: number;
  warehouseId: number;
  onDataChanged: () => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({ companyId, branchId, warehouseId, onDataChanged }) => {
  const [data, setData] = useState<InventoryResponse | null>(null);
  const [tab, setTab] = useState<'catalog' | 'transfer' | 'opname' | 'movements'>('catalog');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Add Product
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Beverage');
  const [avgCost, setAvgCost] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [initQty, setInitQty] = useState('10');

  // Transfer
  const [trfProductId, setTrfProductId] = useState(0);
  const [fromWh, setFromWh] = useState(0);
  const [toWh, setToWh] = useState(0);
  const [trfQty, setTrfQty] = useState('5');

  // Opname
  const [opProductId, setOpProductId] = useState(0);
  const [opWh, setOpWh] = useState(warehouseId);
  const [opQty, setOpQty] = useState('0');
  const [opReason, setOpReason] = useState('Stock Opname Berkala');

  const loadInv = async () => {
    setError('');
    try {
      const res = await apiFetch<InventoryResponse>(`/api/inventory?companyId=${companyId}`);
      setData(res);
      if (res.products.length > 0) {
        if (trfProductId === 0) setTrfProductId(res.products[0].id);
        if (opProductId === 0) setOpProductId(res.products[0].id);
      }
      if (res.warehouses.length > 0) {
        if (fromWh === 0) setFromWh(res.warehouses[0].id);
        if (toWh === 0) setToWh(res.warehouses[1]?.id || res.warehouses[0].id);
        setOpWh(warehouseId || res.warehouses[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat persediaan.');
    }
  };

  useEffect(() => {
    setTrfProductId(0);
    setFromWh(0);
    setToWh(0);
    loadInv();
  }, [companyId]);

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/inventory/products', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          sku,
          name,
          category,
          avgCost: Number(avgCost) || 0,
          sellPrice: Number(sellPrice) || 0,
          initialWarehouseId: warehouseId,
          initialQty: Number(initQty) || 0,
        }),
      });
      setSku('');
      setName('');
      setAvgCost('');
      setSellPrice('');
      setSuccess('Produk baru ditambahkan ke katalog & gudang.');
      await loadInv();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah produk.');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/inventory/transfer', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          productId: trfProductId,
          fromWarehouseId: fromWh,
          toWarehouseId: toWh,
          qty: Number(trfQty),
        }),
      });
      setSuccess('Transfer stok antar gudang selesai.');
      await loadInv();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer stok gagal.');
    }
  };

  const handleOpname = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId,
          warehouseId: opWh,
          productId: opProductId,
          actualQty: Number(opQty),
          reason: opReason,
        }),
      });
      setSuccess('Stock opname disesuaikan & jurnal selisih stok otomatis terposting.');
      await loadInv();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock opname gagal.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">Persediaan Multi-Gudang &amp; Kartu Stok</h1>
          <p className="text-xs text-slate-500">Penilaian Moving Average real-time, transfer antar gudang, dan penyesuaian stok opname.</p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              ['catalog', 'Stok & Valuasi'],
              ['transfer', 'Transfer Gudang'],
              ['opname', 'Stock Opname'],
              ['movements', 'Kartu Stok'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === k ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {tab === 'catalog' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">SKU / Produk</th>
                  <th className="py-2 font-medium">Rincian Gudang</th>
                  <th className="py-2 font-medium text-right">HPP Avg</th>
                  <th className="py-2 font-medium text-right">Harga Jual</th>
                  <th className="py-2 font-medium text-right">Total Nilai</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.products.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-2">
                      <p className="font-semibold">{p.name}</p>
                      <p className="font-mono text-[11px] text-slate-500">{p.sku} · {p.category}</p>
                    </td>
                    <td className="py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                      {p.warehouseStocks?.map((ws) => `${ws.warehouse_name}: ${formatNumber(ws.qty_on_hand)}`).join(' · ')}
                    </td>
                    <td className="py-2.5 text-right font-mono">{formatIDR(p.avg_cost)}</td>
                    <td className="py-2.5 text-right font-mono">{formatIDR(p.sell_price)}</td>
                    <td className="py-2.5 text-right font-mono font-semibold">{formatIDR(p.valuation)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleAddProduct} className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5">
              <Plus className="w-4 h-4" /> Tambah Produk Baru
            </h2>
            <input required placeholder="SKU (Contoh: SKU-099)" value={sku} onChange={(e) => setSku(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <input required placeholder="Nama Produk" value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <input placeholder="Kategori" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-2">
              <input required type="number" min={0} placeholder="Harga Beli (HPP)" value={avgCost} onChange={(e) => setAvgCost(e.target.value)} className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              <input required type="number" min={0} placeholder="Harga Jual" value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <input type="number" min={0} placeholder="Stok Awal Gudang Aktif" value={initQty} onChange={(e) => setInitQty(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Simpan Produk</button>
          </form>
        </div>
      )}

      {tab === 'transfer' && data && (
        <form onSubmit={handleTransfer} className="max-w-xl p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-sm font-semibold flex items-center gap-2"><ArrowRightLeft className="w-4 h-4" /> Transfer Stok Antar Gudang</h2>
          <select value={trfProductId} onChange={(e) => setTrfProductId(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium mb-1">Gudang Asal</label>
              <select value={fromWh} onChange={(e) => setFromWh(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.warehouses.map((w) => (<option key={w.id} value={w.id}>{w.name}</option>))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">Gudang Tujuan</label>
              <select value={toWh} onChange={(e) => setToWh(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.warehouses.map((w) => (<option key={w.id} value={w.id}>{w.name}</option>))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium mb-1">Jumlah Dipindahkan</label>
            <input type="number" min={1} value={trfQty} onChange={(e) => setTrfQty(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Proses Transfer Stok</button>
        </form>
      )}

      {tab === 'opname' && data && (
        <form onSubmit={handleOpname} className="max-w-xl p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-sm font-semibold flex items-center gap-2"><ClipboardCheck className="w-4 h-4" /> Stock Opname &amp; Penyesuaian Jurnal Otomatis</h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium mb-1">Gudang</label>
              <select value={opWh} onChange={(e) => setOpWh(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.warehouses.map((w) => (<option key={w.id} value={w.id}>{w.name}</option>))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">Produk</label>
              <select value={opProductId} onChange={(e) => setOpProductId(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.products.map((p) => (<option key={p.id} value={p.id}>{p.sku} — {p.name}</option>))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium mb-1">Stok Fisik Sebenarnya</label>
              <input type="number" min={0} value={opQty} onChange={(e) => setOpQty(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">Alasan Penyesuaian</label>
              <input value={opReason} onChange={(e) => setOpReason(e.target.value)} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Simpan Opname &amp; Posting Jurnal</button>
        </form>
      )}

      {tab === 'movements' && data && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <h2 className="font-display text-sm font-semibold mb-3">Kartu Stok &amp; Mutasi Barang</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2 font-medium">Referensi</th>
                <th className="py-2 font-medium">Tipe</th>
                <th className="py-2 font-medium">Produk</th>
                <th className="py-2 font-medium">Gudang</th>
                <th className="py-2 font-medium text-right">Perubahan</th>
                <th className="py-2 font-medium text-right">Saldo Akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.movements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 font-mono font-semibold">{m.ref_no}</td>
                  <td className="py-2">{m.movement_type}</td>
                  <td className="py-2">{m.sku} · {m.product_name}</td>
                  <td className="py-2 text-slate-500">{m.warehouse_name}</td>
                  <td className={`py-2 text-right font-mono font-semibold ${m.qty_delta >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-600'}`}>
                    {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta}
                  </td>
                  <td className="py-2 text-right font-mono">{m.balance_after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
