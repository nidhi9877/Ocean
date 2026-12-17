import { useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';

const API = '/api';
const monthKey = (d) => { const t = new Date(d); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };
const monthLabel = (key) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const dateLabel = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const unitsSold = (sales) => sales.reduce((sum, s) => sum + s.quantity, 0);
export const soldThisMonth = (sales) => sales.filter(s => monthKey(s.sold_at) === monthKey(new Date()));

const COLUMNS = [
  ['Date Sold', s => dateLabel(s.sold_at)],
  ['Equipment', s => s.equipment],
  ['Manufacturer', s => s.manufacturer],
  ['Model', s => s.model],
  ['Part Name', s => s.part_name],
  ['Part No.', s => s.part_number],
  ['Serial No.', s => s.serial_number],
  ['Category', s => s.part_category],
  ['Condition', s => s.condition],
  ['QTY Sold', s => s.quantity],
];

export function soldSheet(sales) {
  const header = ['#', ...COLUMNS.map(([label]) => label), 'Department', 'Location'];
  const rows = sales.map((s, i) => [i + 1, ...COLUMNS.map(([, value]) => value(s) ?? ''), s.department ?? '', s.location ?? '']);
  const total = header.map(h => (h === 'Date Sold' ? 'Total' : h === 'QTY Sold' ? unitsSold(sales) : ''));
  const ws = XLSX.utils.aoa_to_sheet(sales.length ? [header, ...rows, total] : [header, ['', 'No items marked as sold yet.']]);
  ws['!cols'] = [5, 13, 22, 20, 18, 28, 18, 16, 14, 13, 10, 20, 24].map(wch => ({ wch }));
  return ws;
}

const th = { padding: '0.6rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap' };
const td = { padding: '0.55rem 0.6rem', color: 'var(--text-secondary)' };

// "Sold Items" in Seller Intelligence: everything the seller marked as sold, newest first.
export default function SoldItems({ sales, token, canUndo, onUndone }) {
  const [month, setMonth] = useState('');
  const [undoing, setUndoing] = useState(null);
  const months = [...new Set(sales.map(s => monthKey(s.sold_at)))];
  const period = months.includes(month) ? month : ''; // the month may be gone after an undo
  const shown = period ? sales.filter(s => monthKey(s.sold_at) === period) : sales;

  const download = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, soldSheet(shown), 'Sold Items');
    XLSX.writeFile(wb, `Sold_Items_${period || 'All_Time'}.xlsx`);
  };

  const undo = async (sale) => {
    if (!window.confirm(`Undo this sale? ${sale.quantity} × ${sale.part_name || sale.equipment} will go back into your stock.`)) return;
    setUndoing(sale.id);
    try {
      await axios.delete(`${API}/seller/sales/${sale.id}`, { headers: { Authorization: `Bearer ${token}` } });
      toast.success('Sale undone. The stock is back in your list.');
      onUndone(sale.id);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not undo this sale.');
    } finally {
      setUndoing(null);
    }
  };

  if (sales.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '2.5rem', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px dashed var(--border-color)', color: 'var(--text-secondary)' }}>
        No items marked as sold yet. Use the <strong>Sold</strong> button next to a product in your list.
      </div>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.7rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          <select aria-label="Period" value={period} onChange={e => setMonth(e.target.value)}
            style={{ padding: '0.4rem 0.6rem', borderRadius: 6, border: '1px solid #b0b8c8', background: '#fff', color: '#1a1a2e', fontSize: '0.85rem' }}>
            <option value="">All time</option>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          <span><strong>{unitsSold(shown).toLocaleString()}</strong> sold in {shown.length} {shown.length === 1 ? 'entry' : 'entries'}</span>
        </div>
        <button type="button" className="btn" onClick={download} style={{ padding: '0.45rem 1rem', fontSize: '0.82rem', background: '#047857', color: '#fff' }}>
          Download Sold Items (.xlsx)
        </button>
      </div>
      <div style={{ maxHeight: 380, overflow: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
          <thead>
            <tr style={{ background: 'var(--bg-surface)', position: 'sticky', top: 0, zIndex: 2 }}>
              {COLUMNS.map(([label]) => <th key={label} style={th}>{label}</th>)}
              <th style={th}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(s => (
              <tr key={s.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                {COLUMNS.map(([label, value]) => (
                  <td key={label} style={{ ...td, ...(label === 'Date Sold' && { whiteSpace: 'nowrap' }), ...(label === 'QTY Sold' && { fontWeight: 700, color: '#047857', textAlign: 'center' }) }}>
                    {value(s) || '—'}
                  </td>
                ))}
                <td style={td}>
                  <button type="button" onClick={() => undo(s)} disabled={!canUndo || undoing !== null}
                    title={canUndo ? 'Put this stock back in your list' : 'Save or cancel your edits first'}
                    style={{ background: 'none', border: '1px solid #b0b8c8', borderRadius: 4, padding: '0.2rem 0.55rem', fontSize: '0.76rem', cursor: canUndo ? 'pointer' : 'not-allowed', color: 'var(--text-secondary)' }}>
                    Undo
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
