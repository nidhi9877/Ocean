import { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';

const API = '/api';
const inputStyle = { width: '100%', padding: '0.55rem 0.75rem', border: '1px solid #b0b8c8', borderRadius: 6, background: '#fff', color: '#1a1a2e', fontSize: '0.9rem', fontFamily: 'inherit', boxSizing: 'border-box' };
const labelStyle = { display: 'block', marginBottom: '0.25rem', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)' };

// Same item asked for twice, ignoring upper / lower case
export const requestKey = (r) => [r.item, r.manufacturer, r.model].map(v => String(v || '').trim().toLowerCase()).join('|');

// Asks MarineStockHub for stock that isn't in the marketplace.
// initial: { item, manufacturer, model, search_query } taken from the search or the ship / wish list row
export default function RequestStockModal({ token, initial, onClose, onSent }) {
  const [form, setForm] = useState({ item: '', manufacturer: '', model: '', quantity: '', note: '', ...initial });
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const field = (key) => ({ id: `request-${key}`, value: form[key] || '', onChange: e => setForm(prev => ({ ...prev, [key]: e.target.value })), style: inputStyle });

  const submit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    try {
      const { data } = await axios.post(`${API}/buyer/stock-requests`, form, { headers: { Authorization: `Bearer ${token}` } });
      toast.success('Request sent. MarineStockHub will look for this stock and contact you.', { duration: 6000 });
      onSent(data);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Your request could not be sent. Please try again.');
      setSending(false);
    }
  };

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-label="Request stock"
        onSubmit={submit}
        onClick={e => e.stopPropagation()}
        style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', boxShadow: '0 25px 60px rgba(0,0,0,0.35)', width: 540, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.5rem' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
          <div>
            <h3 style={{ margin: 0, fontFamily: "'Outfit',sans-serif", fontSize: '1.25rem', color: 'var(--text-primary)' }}>Request stock</h3>
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.87rem', color: 'var(--text-secondary)' }}>
              Tell us what you need. The MarineStockHub team will look for it and contact you.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ alignSelf: 'flex-start', background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-muted)' }}>✕</button>
        </div>

        <div className="request-stock-grid">
          <div style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="request-item" style={labelStyle}>Equipment or part needed *</label>
            <input {...field('item')} required maxLength={255} autoFocus placeholder="e.g. Radar magnetron, part no. E3560" />
          </div>
          <div>
            <label htmlFor="request-manufacturer" style={labelStyle}>Manufacturer</label>
            <input {...field('manufacturer')} maxLength={255} placeholder="e.g. Furuno" />
          </div>
          <div>
            <label htmlFor="request-model" style={labelStyle}>Model</label>
            <input {...field('model')} maxLength={255} placeholder="e.g. FAR-2127" />
          </div>
          <div>
            <label htmlFor="request-quantity" style={labelStyle}>Quantity</label>
            <input {...field('quantity')} type="number" min={1} max={1000000} step={1} placeholder="e.g. 2" />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="request-note" style={labelStyle}>Anything else we should know?</label>
            <textarea {...field('note')} maxLength={500} rows={3} placeholder="e.g. Needed in Singapore before 20 January" />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '1.1rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ padding: '0.5rem 1.2rem', fontSize: '0.87rem' }}>Cancel</button>
          <button type="submit" className="btn" disabled={sending || !form.item?.trim()} style={{ padding: '0.5rem 1.3rem', fontSize: '0.87rem', background: '#047857', color: '#fff' }}>
            {sending ? 'Sending...' : 'Send request'}
          </button>
        </div>
      </form>
    </div>
  );
}
