import React, { useEffect, useState } from 'react';
import { RefreshCw, Copy, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../utils/format';

interface ArchitectureResponse {
  layers: Array<{ layer: string; components: string[]; responsibility: string }>;
  erdDomains: Array<{ domain: string; tables: Array<{ name: string; pk: string; fks: string[]; columns: string }> }>;
  googleSheets: Array<{ spreadsheet: string; sheets: Array<{ name: string; columns: string; role: string }> }>;
  mysqlDdl: string;
  appsScriptCode: string;
  syncLogs: Array<{ id: number; sync_id: string; domain: string; direction: string; version: number; status: string; records_count: number; payload_hash: string; note: string; synced_at: string }>;
}

interface ArchitectureSyncViewProps {
  companyId: number;
}

export const ArchitectureSyncView: React.FC<ArchitectureSyncViewProps> = ({ companyId }) => {
  const [data, setData] = useState<ArchitectureResponse | null>(null);
  const [tab, setTab] = useState<'arch' | 'erd' | 'mysql' | 'sheets' | 'sync'>('arch');
  const [syncDomain, setSyncDomain] = useState('PRODUCTS_CATALOG');
  const [syncDirection, setSyncDirection] = useState('BIDIRECTIONAL');
  const [msg, setMsg] = useState('');

  const loadArch = async () => {
    const res = await apiFetch<ArchitectureResponse>(`/api/architecture?companyId=${companyId}`);
    setData(res);
  };

  useEffect(() => {
    loadArch();
  }, [companyId]);

  const handleSync = async () => {
    setMsg('');
    const res = await apiFetch<{ syncId: string; version: number; recordsCount: number }>('/api/sync/trigger', {
      method: 'POST',
      body: JSON.stringify({ companyId, domain: syncDomain, direction: syncDirection }),
    });
    setMsg(`Sinkronisasi ${res.syncId} (v${res.version}) selesai — ${res.recordsCount} entri terverifikasi.`);
    await loadArch();
  };

  const copyText = (txt: string, label: string) => {
    navigator.clipboard?.writeText(txt);
    setMsg(`${label} disalin ke clipboard.`);
    setTimeout(() => setMsg(''), 2500);
  };

  if (!data) return <div className="py-12 text-center text-sm text-slate-500">Memuat cetak biru arsitektur &amp; sinkronisasi...</div>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">Arsitektur Sistem · ERD 15 Domain · MySQL 8+ &amp; Google Sheets Sync</h1>
          <p className="text-xs text-slate-500">Dokumentasi teknis lengkap, migrasi SQL, struktur Google Sheets, Google Apps Script, dan konsol sinkronisasi hybrid.</p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              ['arch', 'Arsitektur 5-Layer'],
              ['erd', 'ERD & Kamus Data'],
              ['mysql', 'MySQL 8+ DDL'],
              ['sheets', 'Sheets & Apps Script'],
              ['sync', 'Hybrid Sync Engine'],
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

      {msg && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {tab === 'arch' && (
        <div className="space-y-3">
          {data.layers.map((l) => (
            <div key={l.layer} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{l.layer}</h2>
                <span className="text-xs text-teal-700 dark:text-teal-400 font-medium">{l.components.length} komponen inti</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">{l.responsibility}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {l.components.map((c) => (
                  <div key={c} className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium">
                    {c}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'erd' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.erdDomains.map((dom) => (
            <div key={dom.domain} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
              <h2 className="font-display text-sm font-semibold text-teal-700 dark:text-teal-400">{dom.domain}</h2>
              {dom.tables.map((t) => (
                <div key={t.name} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold">{t.name}</span>
                    <span className="font-mono text-[11px] text-slate-500">PK: {t.pk} {t.fks.length > 0 ? `· FK: ${t.fks.join(', ')}` : ''}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-words">{t.columns}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'mysql' && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold">Migrasi SQL Produksi MySQL 8.0+ (InnoDB ACID)</h2>
            <button type="button" onClick={() => copyText(data.mysqlDdl, 'Skrip MySQL 8+ DDL')} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5">
              <Copy className="w-3.5 h-3.5" /> Salin SQL
            </button>
          </div>
          <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[520px]">
            {data.mysqlDdl}
          </pre>
        </div>
      )}

      {tab === 'sheets' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {data.googleSheets.map((sp) => (
              <div key={sp.spreadsheet} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                <h2 className="font-mono text-xs font-bold text-teal-700 dark:text-teal-400">{sp.spreadsheet}</h2>
                {sp.sheets.map((sh) => (
                  <div key={sh.name} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <p className="font-semibold">{sh.name}</p>
                    <p className="font-mono text-[10px] text-slate-500 break-words">{sh.columns}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">{sh.role}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold">Google Apps Script Middleware (Code.gs)</h3>
              <button type="button" onClick={() => copyText(data.appsScriptCode, 'Kode Apps Script')} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5">
                <Copy className="w-3.5 h-3.5" /> Salin Code.gs
              </button>
            </div>
            <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
              {data.appsScriptCode}
            </pre>
          </div>
        </div>
      )}

      {tab === 'sync' && (
        <div className="space-y-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-medium mb-1">Domain Sinkronisasi</label>
              <select value={syncDomain} onChange={(e) => setSyncDomain(e.target.value)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                <option value="PRODUCTS_CATALOG">PRODUCTS_CATALOG</option>
                <option value="COA_MASTER">COA_MASTER</option>
                <option value="EXECUTIVE_JOURNALS">EXECUTIVE_JOURNALS</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">Arah Sinkronisasi</label>
              <select value={syncDirection} onChange={(e) => setSyncDirection(e.target.value)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                <option value="BIDIRECTIONAL">BIDIRECTIONAL (SQL Master Wins)</option>
                <option value="PUSH_TO_SHEETS">PUSH_TO_SHEETS</option>
                <option value="PULL_FROM_SHEETS">PULL_FROM_SHEETS</option>
              </select>
            </div>
            <button type="button" onClick={handleSync} className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5" /> Jalankan Sinkronisasi Sekarang
            </button>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <h2 className="font-display text-sm font-semibold mb-3">Log Sinkronisasi Hybrid (Sync ID · Version · Hash SHA-256)</h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">Sync ID</th>
                  <th className="py-2 font-medium">Domain</th>
                  <th className="py-2 font-medium">Arah</th>
                  <th className="py-2 font-medium text-right">Versi</th>
                  <th className="py-2 font-medium text-right">Baris</th>
                  <th className="py-2 font-medium">Status</th>
                  <th className="py-2 font-medium">Hash Integritas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.syncLogs.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 font-mono font-semibold">{s.sync_id}</td>
                    <td className="py-2 font-mono">{s.domain}</td>
                    <td className="py-2 text-slate-500">{s.direction}</td>
                    <td className="py-2 text-right font-mono">v{s.version}</td>
                    <td className="py-2 text-right font-mono">{s.records_count}</td>
                    <td className="py-2 text-teal-700 dark:text-teal-400 font-semibold">{s.status}</td>
                    <td className="py-2 font-mono text-[11px] text-slate-500">{s.payload_hash.slice(0, 16)}...</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
