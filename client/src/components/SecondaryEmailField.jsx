import { useState, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';

// Inline editor for a seller's secondary email (receives buyer enquiries only).
// Used in the Management and Admin seller drawers.
export default function SecondaryEmailField({ sellerId, value, authH, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setDraft(value || ''); setEditing(false); }, [value, sellerId]);

  const save = async (next) => {
    setSaving(true);
    try {
      const res = await axios.put(`/api/management/sellers/${sellerId}/secondary-email`, { secondaryEmail: next }, authH);
      toast.success(res.data.message);
      setEditing(false);
      onSaved?.(res.data.secondary_email);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update secondary email.');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
        <span>{value || '—'}</span>
        <button type="button" className="mg-btn" style={{ padding: '0.2rem 0.6rem', fontSize: '0.78rem' }} onClick={() => setEditing(true)}>
          {value ? 'Edit' : 'Add'}
        </button>
      </span>
    );
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); save(draft); }}
      style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}
    >
      <input
        type="email"
        className="form-input"
        style={{ flex: '1 1 180px', padding: '0.35rem 0.6rem', fontSize: '0.85rem' }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Receives buyer enquiries"
        autoFocus
        disabled={saving}
      />
      <button type="submit" className="mg-btn mg-btn-primary" style={{ padding: '0.3rem 0.7rem', fontSize: '0.78rem' }} disabled={saving}>Save</button>
      {value && (
        <button type="button" className="mg-btn mg-btn-danger" style={{ padding: '0.3rem 0.7rem', fontSize: '0.78rem' }} disabled={saving}
          onClick={() => window.confirm('Remove the secondary email? Enquiries will go to the primary email only.') && save('')}>
          Remove
        </button>
      )}
      <button type="button" className="mg-btn" style={{ padding: '0.3rem 0.7rem', fontSize: '0.78rem' }} disabled={saving}
        onClick={() => { setDraft(value || ''); setEditing(false); }}>
        Cancel
      </button>
    </form>
  );
}
