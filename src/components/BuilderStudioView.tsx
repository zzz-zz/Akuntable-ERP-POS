import React, { useEffect, useState } from 'react';
import { Plus, Trash2, CheckCircle2, Check, X } from 'lucide-react';
import type { CustomFieldDef } from '../types/erp';
import { apiFetch, formatIDR } from '../utils/format';

interface BuildersResponse {
  forms: Array<{
    id: number;
    slug: string;
    title: string;
    description: string;
    version: number;
    fields_json: string;
    entries: Array<{ id: number; entry_no: string; data_json: string; created_by: string; created_at: string }>;
  }>;
  customTables: Array<{
    id: number;
    table_name: string;
    display_name: string;
    columns_json: string;
    rows_json: string;
  }>;
  workflows: Array<{ id: number; name: string; module: string; threshold_amount: number; approver_roles_json: string }>;
  approvals: Array<{ id: number; module: string; doc_no: string; amount: number; requester: string; status: string; decision_note: string }>;
  pageTemplate: { brand_name: string; accent_color: string; sidebar_style: string; portal_sections_json: string } | null;
}

interface BuilderStudioProps {
  companyId: number;
  onBrandUpdated: (newBrand: string) => void;
}

export const BuilderStudioView: React.FC<BuilderStudioProps> = ({ companyId, onBrandUpdated }) => {
  const [data, setData] = useState<BuildersResponse | null>(null);
  const [tab, setTab] = useState<'forms' | 'database' | 'workflow' | 'page'>('forms');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Form Builder state
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [fields, setFields] = useState<CustomFieldDef[]>([
    { id: '1', key: 'judul_dokumen', label: 'Judul / Nama Kegiatan', type: 'text', required: true },
    { id: '2', key: 'nilai_estimasi', label: 'Nilai Estimasi (Rp)', type: 'currency', required: true },
  ]);
  const [activeFormId, setActiveFormId] = useState<number>(0);
  const [entryValues, setEntryValues] = useState<Record<string, unknown>>({});

  // DB Builder state
  const [tblName, setTblName] = useState('');
  const [tblDisplay, setTblDisplay] = useState('');
  const [tblCols, setTblCols] = useState<Array<{ name: string; type: string; nullable: boolean; unique: boolean }>>([
    { name: 'kode_aset', type: 'VARCHAR(32)', nullable: false, unique: true },
    { name: 'lokasi', type: 'VARCHAR(100)', nullable: false, unique: false },
  ]);

  // Workflow state
  const [wfName, setWfName] = useState('');
  const [wfModule, setWfModule] = useState('SALES');
  const [wfThreshold, setWfThreshold] = useState('15000000');

  // Page Builder state
  const [brandName, setBrandName] = useState('AKUNTABLE ERP & POS');
  const [accentColor, setAccentColor] = useState('#0F766E');

  const loadBuilders = async () => {
    setError('');
    try {
      const res = await apiFetch<BuildersResponse>(`/api/builders?companyId=${companyId}`);
      setData(res);
      if (res.forms.length > 0 && activeFormId === 0) {
        setActiveFormId(res.forms[0].id);
      }
      if (res.pageTemplate) {
        setBrandName(res.pageTemplate.brand_name);
        setAccentColor(res.pageTemplate.accent_color);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat studio builder.');
    }
  };

  useEffect(() => {
    setActiveFormId(0);
    loadBuilders();
  }, [companyId]);

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ id: number }>('/api/builders/forms', {
        method: 'POST',
        body: JSON.stringify({ companyId, title: formTitle, description: formDesc, fields }),
      });
      setFormTitle('');
      setFormDesc('');
      setSuccess('Formulir baru tersimpan ke metadata database dan siap diisi.');
      await loadBuilders();
      setActiveFormId(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan formulir.');
    }
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFormId) return;
    setError('');
    try {
      await apiFetch(`/api/builders/forms/${activeFormId}/entries`, {
        method: 'POST',
        body: JSON.stringify({ companyId, data: entryValues }),
      });
      setEntryValues({});
      setSuccess('Entri formulir berhasil disimpan.');
      await loadBuilders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim entri formulir.');
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/builders/tables', {
        method: 'POST',
        body: JSON.stringify({ companyId, tableName: tblName, displayName: tblDisplay, columns: tblCols }),
      });
      setTblName('');
      setTblDisplay('');
      setSuccess('Tabel metadata baru berhasil didaftarkan.');
      await loadBuilders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat tabel.');
    }
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/builders/workflows', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          name: wfName,
          module: wfModule,
          thresholdAmount: Number(wfThreshold) || 0,
          approverRoles: ['FINANCE', 'DIREKTUR'],
        }),
      });
      setWfName('');
      setSuccess('Aturan workflow approval baru aktif.');
      await loadBuilders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat workflow.');
    }
  };

  const handleDecideApproval = async (id: number, decision: 'APPROVED' | 'REJECTED') => {
    setError('');
    try {
      await apiFetch(`/api/builders/approvals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setSuccess(`Pengajuan #${id} telah diputuskan: ${decision}.`);
      await loadBuilders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses keputusan.');
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/builders/branding', {
        method: 'PUT',
        body: JSON.stringify({ companyId, brandName, accentColor, sidebarStyle: 'COMPACT', portalSections: [] }),
      });
      onBrandUpdated(brandName);
      setSuccess('Konfigurasi Page & Branding berhasil dipublikasikan.');
      await loadBuilders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan branding.');
    }
  };

  const activeForm = data?.forms.find((f) => f.id === activeFormId) || data?.forms[0];
  const activeFormFields: CustomFieldDef[] = activeForm ? JSON.parse(activeForm.fields_json || '[]') : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">Customization Studio · No-Code Builders</h1>
          <p className="text-xs text-slate-500">Bangun formulir bisnis, tabel metadata, aturan approval, dan branding portal tanpa mengubah kode program.</p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              ['forms', 'Form Builder'],
              ['database', 'Database Builder'],
              ['workflow', 'Workflow & Approval'],
              ['page', 'Page & Branding Studio'],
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

      {error && <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {success && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {tab === 'forms' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Builder */}
          <form onSubmit={handleSaveForm} className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h2 className="font-display text-sm font-semibold">Desainer Formulir Kustom</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="fb-title" className="block text-[11px] font-medium mb-1">Nama Formulir</label>
                <input id="fb-title" required placeholder="Contoh: Pengajuan Dinas Luar" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              </div>
              <div>
                <label htmlFor="fb-desc" className="block text-[11px] font-medium mb-1">Deskripsi Singkat</label>
                <input id="fb-desc" placeholder="Tujuan formulir" value={formDesc} onChange={(e) => setFormDesc(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Kolom Formulir</span>
                <button
                  type="button"
                  onClick={() =>
                    setFields((p) => [
                      ...p,
                      { id: String(Date.now()), key: `kolom_${p.length + 1}`, label: `Kolom ${p.length + 1}`, type: 'text', required: false },
                    ])
                  }
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Kolom
                </button>
              </div>

              {fields.map((f, idx) => (
                <div key={f.id} className="grid grid-cols-12 gap-2 items-center p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <input
                    aria-label={`Label kolom ${idx + 1}`}
                    value={f.label}
                    onChange={(e) => {
                      const lbl = e.target.value;
                      const key = lbl.toLowerCase().replace(/[^a-z0-9]+/g, '_');
                      setFields((p) => p.map((item, i) => (i === idx ? { ...item, label: lbl, key: key || item.key } : item)));
                    }}
                    className="col-span-5 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <select
                    aria-label={`Tipe kolom ${idx + 1}`}
                    value={f.type}
                    onChange={(e) =>
                      setFields((p) =>
                        p.map((item, i) => (i === idx ? { ...item, type: e.target.value as CustomFieldDef['type'] } : item)),
                      )
                    }
                    className="col-span-4 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="text">Text Input</option>
                    <option value="textarea">Textarea</option>
                    <option value="number">Number</option>
                    <option value="currency">Currency (Rp)</option>
                    <option value="date">Date</option>
                    <option value="dropdown">Dropdown</option>
                    <option value="checkbox">Checkbox</option>
                    <option value="auto_number">Auto Number</option>
                  </select>
                  <label className="col-span-2 flex items-center gap-1 text-[11px]">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => setFields((p) => p.map((item, i) => (i === idx ? { ...item, required: e.target.checked } : item)))}
                    />
                    Wajib
                  </label>
                  <button
                    type="button"
                    aria-label="Hapus kolom"
                    onClick={() => fields.length > 1 && setFields((p) => p.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">
              Simpan &amp; Terbitkan Formulir
            </button>
          </form>

          {/* Right: Live Runner & Submissions */}
          <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold">Preview &amp; Pengisian Formulir Aktif</h2>
              <select
                aria-label="Pilih formulir aktif"
                value={activeForm?.id || ''}
                onChange={(e) => {
                  setActiveFormId(Number(e.target.value));
                  setEntryValues({});
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {data.forms.map((f) => (
                  <option key={f.id} value={f.id}>{f.title} (v{f.version})</option>
                ))}
              </select>
            </div>

            {activeForm && (
              <>
                <form onSubmit={handleSubmitEntry} className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500">{activeForm.description}</p>
                  {activeFormFields.map((fld) => (
                    <div key={fld.id}>
                      <label className="block text-[11px] font-medium mb-1">
                        {fld.label} {fld.required && <span className="text-red-500">*</span>}
                      </label>
                      {fld.type === 'dropdown' ? (
                        <select
                          required={fld.required}
                          value={String(entryValues[fld.key] || '')}
                          onChange={(e) => setEntryValues((p) => ({ ...p, [fld.key]: e.target.value }))}
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="">-- Pilih --</option>
                          {(fld.options || ['Opsi 1', 'Opsi 2']).map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      ) : fld.type === 'checkbox' ? (
                        <label className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={Boolean(entryValues[fld.key])}
                            onChange={(e) => setEntryValues((p) => ({ ...p, [fld.key]: e.target.checked }))}
                          />
                          <span>Ya / Terverifikasi</span>
                        </label>
                      ) : (
                        <input
                          type={fld.type === 'number' || fld.type === 'currency' ? 'number' : fld.type === 'date' ? 'date' : 'text'}
                          required={fld.required}
                          placeholder={fld.placeholder || fld.defaultValue || ''}
                          value={String(entryValues[fld.key] ?? (fld.type === 'auto_number' ? `AUTO-${Date.now().toString().slice(-4)}` : ''))}
                          onChange={(e) => setEntryValues((p) => ({ ...p, [fld.key]: e.target.value }))}
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      )}
                    </div>
                  ))}
                  <button type="submit" className="px-4 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold">
                    Kirim Entri Formulir
                  </button>
                </form>

                <div>
                  <p className="text-xs font-semibold mb-2">Entri Tersimpan ({activeForm.entries.length})</p>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {activeForm.entries.map((ent) => (
                      <div key={ent.id} className="p-2 rounded border border-slate-200 dark:border-slate-800 text-[11px] flex justify-between gap-2">
                        <span className="font-mono font-semibold">{ent.entry_no}</span>
                        <span className="text-slate-500 truncate">{ent.data_json}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'database' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleCreateTable} className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <h2 className="font-display text-sm font-semibold">Database Builder (Metadata-Driven)</h2>
            <p className="text-[11px] text-slate-500">Tabel bisnis tambahan dibuat dengan prefix aman <code className="font-mono">ext_</code> tanpa memodifikasi tabel inti.</p>
            <input required placeholder="Nama Tabel (misal: cabang_kontrak)" value={tblName} onChange={(e) => setTblName(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <input required placeholder="Nama Tampilan (misal: Kontrak Sewa Cabang)" value={tblDisplay} onChange={(e) => setTblDisplay(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <div className="space-y-1.5">
              {tblCols.map((c, idx) => (
                <div key={idx} className="grid grid-cols-2 gap-2">
                  <input value={c.name} onChange={(e) => setTblCols((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} className="px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                  <input value={c.type} onChange={(e) => setTblCols((p) => p.map((x, i) => (i === idx ? { ...x, type: e.target.value } : x)))} className="px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                </div>
              ))}
              <button type="button" onClick={() => setTblCols((p) => [...p, { name: `col_${p.length + 1}`, type: 'VARCHAR(64)', nullable: true, unique: false }])} className="text-xs text-teal-700 dark:text-teal-400">+ Tambah Kolom</button>
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Buat Tabel Bisnis</button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {data.customTables.map((t) => {
              const cols = JSON.parse(t.columns_json) as Array<{ name: string; type: string; unique: boolean }>;
              const rows = JSON.parse(t.rows_json) as Array<Record<string, unknown>>;
              return (
                <div key={t.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                  <div className="flex justify-between items-center">
                    <h3 className="font-display text-sm font-semibold">{t.display_name}</h3>
                    <span className="font-mono text-xs text-teal-700 dark:text-teal-400">{t.table_name}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">
                    CREATE TABLE {t.table_name} ({cols.map((c) => `${c.name} ${c.type}${c.unique ? ' UNIQUE' : ''}`).join(', ')});
                  </p>
                  <p className="text-xs text-slate-500">{rows.length} baris tersimpan.</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'workflow' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleCreateWorkflow} className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <h2 className="font-display text-sm font-semibold">Tambah Aturan Approval</h2>
            <input required placeholder="Nama Aturan Approval" value={wfName} onChange={(e) => setWfName(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <select value={wfModule} onChange={(e) => setWfModule(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
              <option value="SALES">Penjualan</option>
              <option value="PURCHASING">Pembelian</option>
              <option value="FINANCE">Pengeluaran Kas/Bank</option>
              <option value="JOURNAL">Jurnal Manual</option>
            </select>
            <input type="number" min={0} placeholder="Ambang Nominal (Rp)" value={wfThreshold} onChange={(e) => setWfThreshold(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Simpan Aturan Workflow</button>
          </form>

          <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h3 className="font-display text-sm font-semibold">Kotak Masuk Persetujuan (Approval Queue)</h3>
            <div className="space-y-2">
              {data.approvals.map((ap) => (
                <div key={ap.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold">{ap.doc_no} · {ap.module} · <span className="font-mono">{formatIDR(ap.amount)}</span></p>
                    <p className="text-[11px] text-slate-500">Pemohon: {ap.requester} · {ap.decision_note}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`font-semibold ${ap.status === 'APPROVED' ? 'text-teal-700 dark:text-teal-400' : ap.status === 'REJECTED' ? 'text-red-600' : 'text-amber-600'}`}>
                      {ap.status}
                    </span>
                    {ap.status === 'PENDING' && (
                      <>
                        <button type="button" onClick={() => handleDecideApproval(ap.id, 'APPROVED')} className="px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] flex items-center gap-1">
                          <Check className="w-3 h-3" /> Setujui
                        </button>
                        <button type="button" onClick={() => handleDecideApproval(ap.id, 'REJECTED')} className="px-2.5 py-1 rounded border border-red-300 text-red-600 text-[11px] flex items-center gap-1">
                          <X className="w-3 h-3" /> Tolak
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'page' && (
        <form onSubmit={handleSaveBranding} className="max-w-xl p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-sm font-semibold">Page &amp; White-Label Branding Studio</h2>
          <div>
            <label htmlFor="pb-brand" className="block text-[11px] font-medium mb-1">Nama Aplikasi / White-Label Header</label>
            <input id="pb-brand" required value={brandName} onChange={(e) => setBrandName(e.target.value)} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
          </div>
          <div>
            <label htmlFor="pb-color" className="block text-[11px] font-medium mb-1">Warna Aksen Utama</label>
            <input id="pb-color" type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="h-9 w-20 rounded border border-slate-300 dark:border-slate-700" />
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Publikasikan Perubahan Tampilan</button>
        </form>
      )}
    </div>
  );
};
