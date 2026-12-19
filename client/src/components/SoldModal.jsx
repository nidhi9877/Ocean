import { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';

const API = '/api';
// An item listed without a quantity can still be marked as sold once
const stockOf = (p) => Math.max(1, Number(p.quantity) || 0);
const titleOf = (p) => p.product_name || p.category || `Part No. ${p.part_number || '—'}`;

const cell = { padding: '0.55rem 0.6rem', textAlign: 'left', verticalAlign: 'middle' };

// Asks how many of each item were sold and records it.
// onSold: called with [{ product_id, quantity }] once saved
export default function SoldModal({ products, token, onClose, onSold }) {
  const [counts, setCounts] = useState(() => Object.fromEntries(products.map(p => [p.id, String(stockOf(p))])));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isValid = (p) => /^\d+$/.test(counts[p.id]) && Number(counts[p.id]) >= 1 && Number(counts[p.id]) <= stockOf(p);
  const allValid = products.every(isValid);
  const total = products.reduce((sum, p) => sum + (isValid(p) ? Number(counts[p.id]) : 0), 0);

  const submit = async (e) => {
    e.preventDefault();
    if (!allValid || saving) return;
    setSaving(true);
    try {
      const res = await axios.post(`${API}/seller/products/sold`, {
        items: products.map(p => ({ id: p.id, quantity: Number(counts[p.id]) })),
      }, { headers: { Authorization: `Bearer ${token}` } });
      toast.success(`${total} item${total === 1 ? '' : 's'} marked as sold. See Seller Intelligence › Sold Items.`);
      onSold(res.data.sold);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not mark as sold. Please try again.');
      setSaving(false);
    }
  };

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-label="Mark as sold"
        onSubmit={submit}
        onClick={e => e.stopPropagation()}
        style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', boxShadow: '0 25px 60px rgba(0,0,0,0.35)', width: 680, maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ padding: '1.1rem 1.4rem', borderBottom: '1px solid var(--border-color)' }}>
          <h3 style={{ margin: 0, fontFamily: "'Outfit',sans-serif", fontSize: '1.2rem', color: 'var(--text-primary)' }}>Mark as sold</h3>
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            Enter how many were sold. An item with none left is removed from the marketplace.
          </p>
        </div>

        <div style={{ overflow: 'auto', padding: '0.5rem 1rem' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ color: 'var(--text-muted)', borderBottom: '2px solid var(--border-color)' }}>
                <th style={cell}>Item</th>
                <th style={{ ...cell, whiteSpace: 'nowrap' }}>In stock</th>
                <th style={cell}>Sold</th>
                <th style={cell}>Left</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p, i) => {
                const left = stockOf(p) - Number(counts[p.id]);
                return (
                  <tr key={p.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={cell}>
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{titleOf(p)}</div>
                      <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)' }}>
                        {[p.category, p.brand, p.model_number, p.part_number && `Part No. ${p.part_number}`].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td style={cell}>{stockOf(p)}</td>
                    <td style={cell}>
                      <input
                        type="number" min={1} max={stockOf(p)} step={1}
                        aria-label={`Quantity sold of ${titleOf(p)}`}
                        autoFocus={i === 0}
                        value={counts[p.id]}
                        onFocus={e => e.target.select()}
                        onChange={e => setCounts(prev => ({ ...prev, [p.id]: e.target.value }))}
                        style={{ width: 80, padding: '0.35rem 0.5rem', borderRadius: 4, border: `1px solid ${isValid(p) ? '#b0b8c8' : '#dc2626'}`, background: '#fff', color: '#1a1a2e' }}
                      />
                    </td>
                    <td style={{ ...cell, whiteSpace: 'nowrap', color: isValid(p) ? 'var(--text-secondary)' : '#dc2626' }}>
                      {!isValid(p) ? `1 to ${stockOf(p)}` : left === 0 ? 'Sold out' : left}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '0.9rem 1.4rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ padding: '0.5rem 1.2rem', fontSize: '0.85rem' }}>Cancel</button>
          <button type="submit" disabled={!allValid || saving} className="btn" style={{ padding: '0.5rem 1.2rem', fontSize: '0.85rem', background: '#047857', color: '#fff' }}>
            {saving ? 'Saving...' : allValid ? `Mark ${total} as sold` : 'Mark as sold'}
          </button>
        </div>
      </form>
    </div>
  );
}
