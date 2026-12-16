import { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';

const API = '/api';
const fmt = (n) => Number(n || 0).toLocaleString();
const plural = (n, word) => `${fmt(n)} ${word}${Number(n) === 1 ? '' : 's'}`;

const TABS = {
  available: {
    label: 'Available Items',
    gradient: 'linear-gradient(135deg, #059669, #10b981)',
    color: '#059669',
    qtyLabel: 'Total Spares Qty',
    namesLabel: 'Available Parts Preview',
    names: (r) => r.parts,
    sheet: 'Available Items',
    empty: 'No items are in stock in the marketplace right now.',
  },
  unavailable: {
    label: 'Not Available Items (Compatible Options)',
    gradient: 'linear-gradient(135deg, #f59e0b, #f97316)',
    color: '#d97706',
    qtyLabel: 'Available Quantity/Set',
    namesLabel: 'Available Brand',
    names: (r) => r.brands,
    sheet: 'Not Available Items',
    empty: 'All listed equipment is in stock.',
  },
};

const th = { padding: '0.65rem 0.75rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-muted)' };
const td = { padding: '0.6rem 0.75rem', color: 'var(--text-secondary)' };
const center = { textAlign: 'center' };

function StatCard({ title, value, sub, color = 'var(--text-primary)', border = 'var(--border-color)' }) {
  return (
    <div className="glass-card" style={{ padding: '1rem', background: 'var(--bg-surface)', border: `1px solid ${border}`, borderRadius: 'var(--radius-md)' }}>
      <span style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', color, letterSpacing: '0.5px' }}>{title}</span>
      <div style={{ fontSize: '1.6rem', fontWeight: 700, color, marginTop: '0.25rem' }}>{value}</div>
      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{sub}</span>
    </div>
  );
}

// "My Marketplace": the reseller counterpart of Buyer Intelligence, covering the whole
// marketplace because resellers have no ship specifications to match against.
export default function MarketplaceIntelligenceModal({ token, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('available');
  const [query, setQuery] = useState('');

  useEffect(() => {
    axios.get(`${API}/buyer/marketplace-intelligence`, { headers: { Authorization: `Bearer ${token}` } })
      .then(res => setData(res.data))
      .catch(err => toast.error(err.response?.data?.error || 'Failed to load My Marketplace.'))
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const downloadExcel = () => {
    const wb = XLSX.utils.book_new();
    Object.entries(TABS).forEach(([key, t]) => {
      const rows = data[key].map((r, i) => ({
        '#': i + 1,
        'Equipment': r.equipment || '—',
        'Manufacturer': r.manufacturer || '—',
        'Number of Sellers': r.sellers,
        [t.qtyLabel]: r.quantity,
        // Excel rejects cells longer than 32,767 characters
        [t.namesLabel]: t.names(r).join(', ').slice(0, 32000) || '—',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ '#': '', 'Equipment': t.empty }]), t.sheet);
    });
    XLSX.writeFile(wb, `My_Marketplace_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const s = data?.summary;
  const cfg = TABS[tab];
  const q = query.trim().toLowerCase();
  const rows = (data?.[tab] || []).filter(r =>
    !q || [r.equipment, r.manufacturer, ...cfg.names(r)].some(v => (v || '').toLowerCase().includes(q)));

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', animation: 'fadeIn 0.2s', padding: '1rem' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="My Marketplace"
        style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', boxShadow: '0 25px 60px rgba(0,0,0,0.35)', width: 980, maxWidth: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', animation: 'scaleIn 0.25s', border: '1px solid var(--border-color)' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'linear-gradient(135deg, rgba(5,150,105,0.08), rgba(16,185,129,0.08))' }}>
          <div>
            <h3 style={{ fontFamily: "'Outfit',sans-serif", fontSize: '1.3rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>My Marketplace</h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '0.25rem 0 0' }}>
              Live availability of equipment and spare parts across MarineStockHub
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', fontSize: '1.3rem', cursor: 'pointer', color: 'var(--text-muted)', padding: '0.25rem' }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, padding: '1.5rem', overflowY: 'auto', background: 'var(--bg-body)' }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
              <h4 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-primary)' }}>Analyzing Market Availability...</h4>
            </div>
          ) : !data ? (
            <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>Failed to load My Marketplace.</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem', marginBottom: '1.5rem' }}>
                <StatCard title="Marketplace Equipment" value={fmt(s.total_equipment)} sub="Equipment + manufacturer lines" />
                <StatCard
                  title="Available In Market" color="#059669" border="rgba(5,150,105,0.3)"
                  value={<>{fmt(s.equipment_with_stock)} <span style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-muted)' }}>/ {fmt(s.total_equipment)}</span></>}
                  sub={`${fmt(s.equipment_out_of_stock)} out of stock`}
                />
                <StatCard title="Market Parts" value={fmt(s.total_market_listings)} sub={`In-stock listings from ${plural(s.total_sellers, 'seller')}`} color="var(--accent-primary)" border="rgba(37,99,235,0.3)" />
                <StatCard title="Total Quantity Available" value={fmt(s.total_market_quantity)} sub="Units in supplier inventory" />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
                <input
                  className="form-input"
                  aria-label="Filter equipment, manufacturer or part"
                  placeholder="Filter equipment, manufacturer or part"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  style={{ flex: '1 1 220px', maxWidth: 320, padding: '0.5rem 0.85rem', fontSize: '0.85rem' }}
                />
                <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', background: 'var(--bg-surface)', padding: '0.25rem', borderRadius: 'var(--radius-full)', border: '1px solid var(--border-color)' }}>
                  {Object.entries(TABS).map(([key, t]) => {
                    const active = tab === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setTab(key)}
                        style={{ padding: '0.45rem 1rem', borderRadius: 'var(--radius-full)', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.45rem', transition: 'all 0.15s', border: 'none', background: active ? t.gradient : 'transparent', color: active ? 'white' : 'var(--text-secondary)' }}
                      >
                        <span>{t.label}</span>
                        <span style={{ background: active ? 'rgba(255,255,255,0.25)' : 'rgba(37,99,235,0.1)', color: active ? 'white' : t.color, padding: '0.1rem 0.5rem', borderRadius: '1rem', fontSize: '0.72rem', fontWeight: 700 }}>
                          {fmt(data[key].length)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {rows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px dashed var(--border-color)', color: 'var(--text-secondary)' }}>
                  {q && data[tab].length > 0 ? `Nothing matches "${query.trim()}".` : cfg.empty}
                </div>
              ) : (
                <div style={{ maxHeight: 340, overflow: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-surface)', borderBottom: '2px solid var(--border-color)', position: 'sticky', top: 0, zIndex: 2 }}>
                        <th style={{ ...th, width: 40 }}>#</th>
                        <th style={th}>Equipment</th>
                        <th style={th}>Manufacturer</th>
                        <th style={{ ...th, ...center }}>Number of Sellers</th>
                        <th style={{ ...th, ...center }}>{cfg.qtyLabel}</th>
                        <th style={th}>{cfg.namesLabel}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => {
                        const names = cfg.names(r);
                        return (
                          <tr key={`${r.equipment}|${r.manufacturer}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ ...td, color: 'var(--text-muted)' }}>{i + 1}</td>
                            <td style={{ ...td, fontWeight: 600, color: 'var(--text-primary)' }}>{r.equipment || '—'}</td>
                            <td style={td}>{r.manufacturer || '—'}</td>
                            <td style={{ ...td, ...center, fontWeight: 600 }}>{r.sellers ? plural(r.sellers, 'seller') : '0'}</td>
                            <td style={{ ...td, ...center, fontWeight: 700, color: r.quantity ? cfg.color : 'var(--text-muted)' }}>{r.quantity ? plural(r.quantity, 'unit') : '0'}</td>
                            <td style={td}>
                              {names.length > 0 ? (
                                <span title={names.join(', ')}>
                                  {names.slice(0, 3).join(', ')}{names.length > 3 && ` + ${names.length - 3} more`}
                                </span>
                              ) : tab === 'unavailable' && !r.quantity ? (
                                <span style={{ color: '#dc2626', fontStyle: 'italic' }}>Out of stock, no compatible options</span>
                              ) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-card)', flexWrap: 'wrap', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            Excel file contains two sheets: "Available Items" and "Not Available Items".
          </span>
          <div style={{ display: 'flex', gap: '0.6rem' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} style={{ padding: '0.5rem 1.25rem', fontSize: '0.85rem' }}>Close</button>
            <button type="button" className="btn btn-primary" onClick={downloadExcel} disabled={!data}
              style={{ padding: '0.55rem 1.4rem', fontSize: '0.88rem', fontWeight: 600, background: 'linear-gradient(135deg, #059669, #10b981)' }}>
              Download (.xlsx)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
