import React, { useEffect } from 'react';
import { Printer, X, CheckCircle2 } from 'lucide-react';
import { formatIDR } from '../utils/format';

export type VoucherDocumentType =
  | 'JOURNAL'
  | 'CASH_BANK'
  | 'SALES_INVOICE'
  | 'PURCHASE_INVOICE'
  | 'FNB_BILL';

export interface PrintVoucherLine {
  label: string;
  sublabel?: string;
  qty?: number;
  unitPrice?: number;
  debit?: number;
  credit?: number;
  total?: number;
}

export interface PrintVoucherData {
  docType: VoucherDocumentType;
  docNo: string;
  docDate: string;
  companyName?: string;
  subtitle?: string;
  counterpartyLabel?: string;
  counterpartyValue?: string;
  statusLabel?: string;
  isValidated?: boolean;
  validatedBy?: string;
  referenceNo?: string;
  lines: PrintVoucherLine[];
  subtotal?: number;
  serviceCharge?: number;
  taxAmount?: number;
  grandTotal: number;
  totalDebit?: number;
  totalCredit?: number;
  notes?: string;
}

interface PrintVoucherModalProps {
  voucher: PrintVoucherData | null;
  onClose: () => void;
}

const DOC_TITLES: Record<VoucherDocumentType, string> = {
  JOURNAL: 'BUKTI JURNAL UMUM (JOURNAL VOUCHER)',
  CASH_BANK: 'BUKTI TRANSAKSI KAS & BANK',
  SALES_INVOICE: 'FAKTUR PENJUALAN (SALES INVOICE)',
  PURCHASE_INVOICE: 'FAKTUR PEMBELIAN (PURCHASE BILL)',
  FNB_BILL: 'STRUK / BILL RESTORAN & F&B',
};

export const PrintVoucherModal: React.FC<PrintVoucherModalProps> = ({ voucher, onClose }) => {
  useEffect(() => {
    if (!voucher) return;
    document.body.classList.add('printing-voucher');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('printing-voucher');
      window.removeEventListener('keydown', onKey);
    };
  }, [voucher, onClose]);

  if (!voucher) return null;

  const isLedgerStyle = voucher.docType === 'JOURNAL' || voucher.docType === 'CASH_BANK';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau cetak dokumen ${voucher.docNo}`}
    >
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Top Action Bar (Hidden when printing) */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950 no-print">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              Pratinjau Cetak · <span className="font-mono text-teal-700 dark:text-teal-400">{voucher.docNo}</span>
            </p>
            <p className="text-[11px] text-slate-500">Dokumen siap dicetak sesuai nomor transaksi resmi.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Dokumen</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau cetak"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet */}
        <div id="print-voucher-sheet" className="p-6 overflow-y-auto space-y-5 bg-white text-slate-900">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
            <div>
              <p className="font-display text-base font-bold tracking-tight text-slate-900">
                {voucher.companyName || 'AKUNTABLE ERP & POS'}
              </p>
              <p className="text-xs font-semibold text-teal-800 mt-0.5">{DOC_TITLES[voucher.docType]}</p>
              {voucher.subtitle && <p className="text-xs text-slate-600 mt-1">{voucher.subtitle}</p>}
            </div>

            <div className="text-right space-y-1">
              <p className="text-[11px] text-slate-500 uppercase tracking-wider">Nomor Transaksi</p>
              <p className="font-mono text-base font-bold text-slate-900">{voucher.docNo}</p>
              <p className="text-xs font-mono text-slate-600">Tanggal: {voucher.docDate}</p>
              <div className="flex items-center justify-end gap-2 pt-0.5">
                {voucher.statusLabel && (
                  <span className="px-2 py-0.5 rounded border border-slate-300 text-[10px] font-mono font-semibold text-slate-700">
                    {voucher.statusLabel}
                  </span>
                )}
                {voucher.isValidated && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-teal-700 text-[10px] font-semibold text-teal-800 bg-teal-50">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>TERVALIDASI</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Metadata Strip */}
          {(voucher.counterpartyValue || voucher.referenceNo || voucher.validatedBy) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              {voucher.counterpartyValue && (
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">
                    {voucher.counterpartyLabel || 'Pihak Terkait'}
                  </p>
                  <p className="font-medium text-slate-900 mt-0.5">{voucher.counterpartyValue}</p>
                </div>
              )}
              {voucher.referenceNo && (
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Referensi Jurnal / Akun</p>
                  <p className="font-mono font-medium text-slate-900 mt-0.5">{voucher.referenceNo}</p>
                </div>
              )}
              {voucher.validatedBy && (
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Divalidasi Oleh</p>
                  <p className="font-mono text-slate-900 mt-0.5">{voucher.validatedBy}</p>
                </div>
              )}
            </div>
          )}

          {/* Line Items Table */}
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-y border-slate-300 bg-slate-100 text-left text-slate-700">
                <th className="py-2 px-2.5 font-semibold w-8">#</th>
                <th className="py-2 px-2.5 font-semibold">{isLedgerStyle ? 'Kode & Nama Akun' : 'Item / Menu'}</th>
                <th className="py-2 px-2.5 font-semibold">{isLedgerStyle ? 'Keterangan' : 'Catatan'}</th>
                {isLedgerStyle ? (
                  <>
                    <th className="py-2 px-2.5 font-semibold text-right">Debit</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Kredit</th>
                  </>
                ) : (
                  <>
                    <th className="py-2 px-2.5 font-semibold text-right">Qty</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Harga</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Subtotal</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {voucher.lines.map((line, i) => (
                <tr key={i}>
                  <td className="py-2 px-2.5 font-mono text-slate-500">{i + 1}</td>
                  <td className="py-2 px-2.5 font-medium text-slate-900">{line.label}</td>
                  <td className="py-2 px-2.5 text-slate-600">{line.sublabel || '-'}</td>
                  {isLedgerStyle ? (
                    <>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {line.debit && line.debit > 0 ? formatIDR(line.debit) : '-'}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {line.credit && line.credit > 0 ? formatIDR(line.credit) : '-'}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">{line.qty ?? 1}</td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatIDR(line.unitPrice ?? 0)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono font-semibold tabular-nums">
                        {formatIDR(line.total ?? 0)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              {isLedgerStyle ? (
                <tr className="border-t-2 border-slate-900 font-bold bg-slate-50">
                  <td colSpan={3} className="py-2.5 px-2.5 text-right">
                    TOTAL SEIMBANG
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                    {formatIDR(voucher.totalDebit ?? voucher.grandTotal)}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                    {formatIDR(voucher.totalCredit ?? voucher.grandTotal)}
                  </td>
                </tr>
              ) : (
                <>
                  {voucher.subtotal !== undefined && (
                    <tr className="border-t border-slate-300">
                      <td colSpan={5} className="py-1.5 px-2.5 text-right text-slate-600">
                        Subtotal
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{formatIDR(voucher.subtotal)}</td>
                    </tr>
                  )}
                  {voucher.serviceCharge !== undefined && voucher.serviceCharge > 0 && (
                    <tr>
                      <td colSpan={5} className="py-1.5 px-2.5 text-right text-slate-600">
                        Service Charge
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                        {formatIDR(voucher.serviceCharge)}
                      </td>
                    </tr>
                  )}
                  {voucher.taxAmount !== undefined && (
                    <tr>
                      <td colSpan={5} className="py-1.5 px-2.5 text-right text-slate-600">
                        Pajak (PPN / PB1)
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                        {formatIDR(voucher.taxAmount)}
                      </td>
                    </tr>
                  )}
                  <tr className="border-t-2 border-slate-900 font-bold bg-slate-50 text-sm">
                    <td colSpan={5} className="py-2.5 px-2.5 text-right">
                      GRAND TOTAL
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-teal-800">
                      {formatIDR(voucher.grandTotal)}
                    </td>
                  </tr>
                </>
              )}
            </tfoot>
          </table>

          {voucher.notes && (
            <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs">
              <span className="font-semibold text-slate-700">Catatan: </span>
              <span className="text-slate-600">{voucher.notes}</span>
            </div>
          )}

          {/* Signatures */}
          <div className="grid grid-cols-3 gap-6 pt-6 text-center text-xs text-slate-600">
            <div>
              <p className="font-medium">Dibuat Oleh,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">Admin / Kasir</p>
            </div>
            <div>
              <p className="font-medium">Diperiksa / Validasi,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">{voucher.validatedBy || 'Accounting / Finance'}</p>
            </div>
            <div>
              <p className="font-medium">Disetujui Oleh,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">Pimpinan / Manager</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
