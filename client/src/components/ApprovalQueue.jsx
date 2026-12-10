import { useState, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { fmtDateTime, hoursSince, timeAgo } from './MgmtUI';

export const APPROVAL_SLA_HOURS = 24;

// Buyers and sellers awaiting review in one list, oldest request first (FIFO review)
export function buildApprovalQueue(pendingSellers, pendingBuyers) {
  return [
    ...pendingSellers.map(s => ({ key: `seller:${s.id}`, kind: 'seller', id: s.id, name: s.company_name, username: s.username, email: s.email, phone: s.phone, country: s.country, created_at: s.created_at, detail: s.description, record: s })),
    ...pendingBuyers.map(b => ({ key: `buyer:${b.id}`, kind: 'buyer', id: b.id, name: b.username, username: b.username, email: b.email, phone: b.phone, country: b.country, created_at: b.created_at, detail: null, record: b })),
  ].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

// Approve / reject one account. Shared by the queue and the account drawers.
export async function reviewAccount({ kind, id, decision, authH, silent = false }) {
  try {
    await axios.put(`/api/management/${kind === 'seller' ? 'sellers' : 'buyers'}/${id}/${decision}`, {}, authH);
    if (!silent) toast.success(`${kind === 'seller' ? 'Seller' : 'Buyer'} ${decision === 'approve' ? 'approved' : 'rejected'} — notification email sent.`);
    return true;
  } catch (err) {
    if (!silent) toast.error(err.response?.data?.error || `Failed to ${decision} ${kind}.`);
    return false;
  }
}

// Approval queue table used by the Management and Admin dashboards.
// onOpen(item) opens the account details; onChanged() is called after any decision.
export default function ApprovalQueue({ pendingSellers, pendingBuyers, authH, onOpen, onChanged }) {
  const [queueFilter, setQueueFilter] = useState('all');
  const [queueQuery, setQueueQuery] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(new Set());

  const queue = useMemo(() => buildApprovalQueue(pendingSellers, pendingBuyers), [pendingSellers, pendingBuyers]);

  const visibleQueue = useMemo(() => {
    const q = queueQuery.trim().toLowerCase();
    return queue.filter(item =>
      (queueFilter === 'all' || item.kind === queueFilter) &&
      (!q || [item.name, item.username, item.email, item.country].some(v => String(v ?? '').toLowerCase().includes(q)))
    );
  }, [queue, queueFilter, queueQuery]);

  const review = async (item, decision, silent = false) => {
    setBusy(prev => new Set(prev).add(item.key));
    const ok = await reviewAccount({ kind: item.kind, id: item.id, decision, authH, silent });
    setBusy(prev => { const n = new Set(prev); n.delete(item.key); return n; });
    return ok;
  };

  const reviewOne = async (item, decision, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    if (await review(item, decision)) {
      setSelected(prev => { const n = new Set(prev); n.delete(item.key); return n; });
      onChanged?.();
    }
  };

  const reviewBulk = async (decision) => {
    const items = visibleQueue.filter(i => selected.has(i.key));
    if (items.length === 0) return;
    if (!window.confirm(`${decision === 'approve' ? 'Approve' : 'Reject'} ${items.length} selected account${items.length > 1 ? 's' : ''}?`)) return;
    const results = await Promise.all(items.map(i => review(i, decision, true)));
    const ok = results.filter(Boolean).length;
    ok && toast.success(`${ok} account${ok > 1 ? 's' : ''} ${decision === 'approve' ? 'approved' : 'rejected'}.`);
    ok < items.length && toast.error(`${items.length - ok} action${items.length - ok > 1 ? 's' : ''} failed.`);
    setSelected(new Set());
    onChanged?.();
  };

  const toggleSelect = (key) => setSelected(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const allVisibleSelected = visibleQueue.length > 0 && visibleQueue.every(i => selected.has(i.key));
  const toggleSelectAll = () => setSelected(allVisibleSelected ? new Set() : new Set(visibleQueue.map(i => i.key)));

  return (
    <div className="mg-card mg-table-card">
      <div className="mg-toolbar">
        <div className="mg-search">
          <input value={queueQuery} onChange={(e) => setQueueQuery(e.target.value)} placeholder="Search name, email, country…" aria-label="Search approval queue" />
        </div>
        <div className="mg-chips">
          {[['all', 'All', queue.length], ['seller', 'Sellers', pendingSellers.length], ['buyer', 'Buyers', pendingBuyers.length]].map(([id, label, count]) => (
            <button key={id} className={`mg-chip ${queueFilter === id ? 'active' : ''}`} onClick={() => { setQueueFilter(id); setSelected(new Set()); }}>
              {label}<span className="mg-chip-count">{count}</span>
            </button>
          ))}
        </div>
        {selected.size > 0 && (
          <div className="mg-bulk">
            <span>{selected.size} selected</span>
            <button className="mg-btn mg-btn-danger" onClick={() => reviewBulk('reject')}>Reject</button>
            <button className="mg-btn mg-btn-success" onClick={() => reviewBulk('approve')}>Approve</button>
          </div>
        )}
      </div>

      {visibleQueue.length === 0 ? (
        <div className="mg-empty-state">
          <div className="mg-empty-icon">✓</div>
          <h3>All caught up</h3>
          <p>No pending registrations to review right now.</p>
        </div>
      ) : (
        <div className="mg-table-wrap">
          <table className="mg-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}><input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} aria-label="Select all" /></th>
                <th>Applicant</th><th>Type</th><th>Contact</th><th>Country</th><th>Waiting</th><th style={{ textAlign: 'right' }}>Decision</th>
              </tr>
            </thead>
            <tbody>
              {visibleQueue.map(item => {
                const overdue = hoursSince(item.created_at) > APPROVAL_SLA_HOURS;
                return (
                  <tr key={item.key} className={selected.has(item.key) ? 'selected' : ''}>
                    <td><input type="checkbox" checked={selected.has(item.key)} onChange={() => toggleSelect(item.key)} aria-label={`Select ${item.name}`} /></td>
                    <td>
                      <button className="mg-link mg-strong" onClick={() => onOpen?.(item)}>{item.name}</button>
                      <div className="mg-sub">@{item.username}{item.detail ? ` · ${item.detail}` : ''}</div>
                    </td>
                    <td><span className={`mg-type mg-type-${item.kind}`}>{item.kind === 'seller' ? 'Seller' : item.record?.role === 'reseller' ? 'Reseller' : 'Buyer'}</span></td>
                    <td><div>{item.email}</div><div className="mg-sub">{item.phone}</div></td>
                    <td>{item.country || '—'}</td>
                    <td>
                      <div className={overdue ? 'mg-overdue' : ''}>{timeAgo(item.created_at)}</div>
                      <div className="mg-sub">{fmtDateTime(item.created_at)}</div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="mg-btn mg-btn-danger" disabled={busy.has(item.key)} onClick={() => reviewOne(item, 'reject', `Reject ${item.name}? They will be notified by email.`)}>Reject</button>
                      <button className="mg-btn mg-btn-success" disabled={busy.has(item.key)} onClick={() => reviewOne(item, 'approve')} style={{ marginLeft: 8 }}>
                        {busy.has(item.key) ? '…' : 'Approve'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
