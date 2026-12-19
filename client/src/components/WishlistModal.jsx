import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import SuggestInput from './SuggestInput';

const API = '/api';
const EMPTY = { equipment: '', manufacturer: '', model: '' };
const FIELDS = [
  { key: 'equipment', suggest: 'category', label: 'Equipment', placeholder: 'Equipment, e.g. Radar' },
  { key: 'manufacturer', suggest: 'brand', label: 'Manufacturer', placeholder: 'Manufacturer, e.g. Furuno' },
  { key: 'model', suggest: 'model_number', label: 'Model', placeholder: 'Model, e.g. FAR-2127' },
];
const STATUS = {
  compatible: { color: '#047857', background: 'rgba(5,150,105,0.12)', label: r => `${r.compatibleCount} listing${r.compatibleCount === 1 ? '' : 's'}` },
  incompatible: { color: '#b45309', background: 'rgba(245,158,11,0.15)', label: () => 'Different specs' },
  not_available: { color: '#dc2626', background: 'rgba(239,68,68,0.12)', label: () => 'Not available' },
};

const inputStyle = { width: '100%', padding: '0.5rem 0.7rem', border: '1px solid #b0b8c8', borderRadius: 6, background: '#fff', color: '#1a1a2e', fontSize: '0.88rem', boxSizing: 'border-box' };
const cell = { padding: '0.5rem 0.6rem', textAlign: 'left' };
const linkBtn = { background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600, padding: '0.2rem 0.4rem' };

function ItemInputs({ value, onChange }) {
  return FIELDS.map((f, i) => (
    <SuggestInput
      key={f.key}
      field={f.suggest}
      context={{ category: value.equipment, brand: value.manufacturer }}
      aria-label={f.label}
      placeholder={f.placeholder}
      maxLength={255}
      autoFocus={i === 0}
      style={inputStyle}
      value={value[f.key]}
      onChange={text => onChange({ ...value, [f.key]: text })}
    />
  ));
}

// "My Marketplace": the reseller's wish list of Equipment / Manufacturer / Model.
// results: Map of item id → how the marketplace matches it
export default function WishlistModal({ token, items, results, onChange, onClose }) {
  const [draft, setDraft] = useState(EMPTY);
  const [editing, setEditing] = useState(null); // { id, equipment, manufacturer, model }
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const formRef = useRef(null);
  const headers = { Authorization: `Bearer ${token}` };

  // Escape closes the window, but not while something is typed or a suggestion list is open
  const hasInput = Boolean(editing || draft.equipment || draft.manufacturer || draft.model);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !e.defaultPrevented && !hasInput && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasInput, onClose]);

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const addItems = async (list) => {
    const { data } = await axios.post(`${API}/buyer/wishlist`, { items: list }, { headers });
    onChange([...items, ...data.added]);
    return data.added.length;
  };

  const add = (e) => {
    e.preventDefault();
    if (!draft.equipment.trim()) return toast.error('Enter the equipment name.');
    run(async () => {
      const added = await addItems([draft]);
      if (!added) return toast.error('This item is already in your wish list.');
      setDraft(EMPTY);
      formRef.current?.querySelector('input')?.focus();
    });
  };

  const saveEdit = (e) => {
    e.preventDefault();
    if (!editing.equipment.trim()) return toast.error('Enter the equipment name.');
    run(async () => {
      const { data } = await axios.put(`${API}/buyer/wishlist/${editing.id}`, editing, { headers });
      onChange(items.map(i => (i.id === data.id ? data : i)));
      setEditing(null);
    });
  };

  const remove = (item) => run(async () => {
    await axios.delete(`${API}/buyer/wishlist/${item.id}`, { headers });
    onChange(items.filter(i => i.id !== item.id));
  });

  const removeAll = () => {
    if (!window.confirm(`Remove all ${items.length} items from your wish list?`)) return;
    run(async () => {
      await axios.delete(`${API}/buyer/wishlist`, { headers });
      onChange([]);
    });
  };

  const upload = (file) => run(async () => {
    let rows;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    } catch {
      return toast.error('This file could not be read. Please upload an Excel (.xlsx, .xls) or CSV file.');
    }
    const list = rows.map(row => {
      const byName = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), String(v).trim()]));
      return {
        equipment: byName.equipment || byName.equipmentname || '',
        manufacturer: byName.manufacturer || byName.brand || '',
        model: byName.model || byName.modelnumber || byName.modelno || '',
      };
    }).filter(r => r.equipment);
    if (list.length === 0) return toast.error('No items found. The file needs an "Equipment" column (Manufacturer and Model are optional).');
    const added = await addItems(list);
    const skipped = list.length - added;
    toast.success(`${added} item${added === 1 ? '' : 's'} added.${skipped ? ` ${skipped} skipped as already listed.` : ''}`);
  });

  const downloadSample = () => {
    const ws = XLSX.utils.json_to_sheet([
      { Equipment: 'Radar', Manufacturer: 'Furuno', Model: 'FAR-2127' },
      { Equipment: 'ECDIS', Manufacturer: 'Transas', Model: 'Navi-Sailor 4000' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Wish List');
    XLSX.writeFile(wb, 'sample_wish_list.xlsx');
  };

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="My Marketplace"
        onClick={e => e.stopPropagation()}
        style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', boxShadow: '0 25px 60px rgba(0,0,0,0.35)', width: 860, maxWidth: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ padding: '1.1rem 1.4rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
          <div>
            <h3 style={{ margin: 0, fontFamily: "'Outfit',sans-serif", fontSize: '1.25rem', color: 'var(--text-primary)' }}>My Marketplace</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Add the equipment you deal in. Your dashboard then shows the stock that matches this wish list.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-muted)' }}>✕</button>
        </div>

        <div style={{ overflowY: 'auto', padding: '1.1rem 1.4rem' }}>
          <form ref={formRef} onSubmit={add} className="wishlist-form">
            <ItemInputs value={draft} onChange={setDraft} />
            <button type="submit" className="btn" disabled={busy} style={{ background: '#047857', color: '#fff', padding: '0.5rem 1.2rem', fontSize: '0.88rem' }}>Add</button>
          </form>
          <p style={{ margin: '0.45rem 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            Only Equipment is required. Leave Manufacturer or Model empty to match any.
          </p>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', margin: '1.1rem 0 0.5rem' }}>
            <strong style={{ fontSize: '0.92rem', color: 'var(--text-primary)' }}>{items.length} item{items.length === 1 ? '' : 's'} in your wish list</strong>
            <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
              <button type="button" onClick={downloadSample} style={{ ...linkBtn, color: 'var(--accent-primary)' }}>Sample Excel</button>
              <button type="button" disabled={busy} onClick={() => fileRef.current.click()} style={{ ...linkBtn, color: 'var(--accent-primary)' }}>Upload Excel</button>
              {items.length > 0 && <button type="button" disabled={busy} onClick={removeAll} style={{ ...linkBtn, color: '#dc2626' }}>Remove all</button>}
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden
                onChange={e => { const file = e.target.files[0]; e.target.value = ''; if (file) upload(file); }} />
            </div>
          </div>

          {items.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 1rem', border: '1px dashed var(--border-color)', borderRadius: 'var(--radius-md)', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              Your wish list is empty. Add your first item above, or upload an Excel file.
            </div>
          ) : (
            <div style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
                    {FIELDS.map(f => <th key={f.key} style={cell}>{f.label}</th>)}
                    <th style={cell}>In marketplace</th>
                    <th style={cell}></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => {
                    if (editing?.id === item.id) {
                      return (
                        <tr key={item.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                          <td colSpan={5} style={cell}>
                            <form className="wishlist-form" onSubmit={saveEdit}>
                              <ItemInputs value={editing} onChange={setEditing} />
                              <div style={{ whiteSpace: 'nowrap' }}>
                                <button type="submit" disabled={busy} style={{ ...linkBtn, color: '#047857' }}>Save</button>
                                <button type="button" onClick={() => setEditing(null)} style={{ ...linkBtn, color: 'var(--text-secondary)' }}>Cancel</button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      );
                    }
                    const result = results.get(item.id);
                    const status = result && STATUS[result.status];
                    return (
                      <tr key={item.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                        <td style={{ ...cell, fontWeight: 600, color: 'var(--text-primary)' }}>{item.equipment}</td>
                        <td style={{ ...cell, color: 'var(--text-secondary)' }}>{item.manufacturer || 'Any'}</td>
                        <td style={{ ...cell, color: 'var(--text-secondary)' }}>{item.model || 'Any'}</td>
                        <td style={cell}>
                          {status && <span style={{ color: status.color, background: status.background, padding: '0.15rem 0.6rem', borderRadius: '1rem', fontSize: '0.76rem', fontWeight: 600, whiteSpace: 'nowrap' }}>{status.label(result)}</span>}
                        </td>
                        <td style={{ ...cell, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button type="button" onClick={() => setEditing({ ...item })} style={{ ...linkBtn, color: 'var(--accent-primary)' }}>Edit</button>
                          <button type="button" disabled={busy} onClick={() => remove(item)} style={{ ...linkBtn, color: '#dc2626' }}>Remove</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={{ padding: '0.9rem 1.4rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose} style={{ padding: '0.5rem 1.4rem', fontSize: '0.88rem' }}>
            {items.length > 0 ? 'Show matching stock' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
