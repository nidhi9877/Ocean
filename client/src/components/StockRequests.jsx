import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { DataTable, StatusPill, fmtDateTime, timeAgo } from './MgmtUI';

const API = '/api';
const CHECK_EVERY_MS = 60 * 1000;

// Management / Admin › Stock Requests: what buyers and resellers looked for and couldn't find.
// Stays mounted in the console, so the team is told about new requests on any page of it.
export default function StockRequests({ authH, onCountChange, refreshKey }) {
  const [requests, setRequests] = useState(null);
  const [busy, setBusy] = useState(null);
  const newestRef = useRef(null); // highest request id seen so far

  const load = useCallback(async (quiet) => {
    try {
      const { data } = await axios.get(`${API}/management/stock-requests`, authH);
      const list = Array.isArray(data) ? data : [];
      const newest = list.reduce((max, r) => Math.max(max, r.id), 0);
      if (newestRef.current !== null && newest > newestRef.current) {
        const fresh = list.filter(r => r.id > newestRef.current);
        toast(fresh.length === 1 ? `New stock request: ${fresh[0].item} (@${fresh[0].username})` : `${fresh.length} new stock requests`, { icon: '🔔', duration: 8000 });
      }
      newestRef.current = newest;
      setRequests(list);
      onCountChange?.(list.filter(r => r.status === 'open').length);
    } catch (err) {
      if (!quiet) {
        toast.error(err.response?.data?.error || 'Failed to load stock requests.');
        setRequests(prev => prev || []);
      }
    }
  }, [authH, onCountChange]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [load, refreshKey]); // refreshKey changes with the console's Refresh button

  const setStatus = async (r, status) => {
    if (status === 'found' && !window.confirm(`Mark "${r.item}" as found? @${r.username} will be emailed that this stock is now available.`)) return;
    setBusy(r.id);
    try {
      const { data } = await axios.put(`${API}/management/stock-requests/${r.id}`, { status }, authH);
      if (data.emailFailed) toast.error(data.message, { duration: 8000 });
      else toast.success(data.message);
      await load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update this request.');
    } finally {
      setBusy(null);
    }
  };

  if (!requests) return <div className="mg-loading" style={{ minHeight: 240 }}><div className="spinner"></div></div>;

  const columns = [
    { key: 'created_at', label: 'Requested', render: r => <div title={fmtDateTime(r.created_at)}>{timeAgo(r.created_at)}</div> },
    {
      key: 'item', label: 'Stock needed',
      render: r => (
        <div style={{ maxWidth: 280, whiteSpace: 'normal' }}>
          <div className="mg-strong">{r.item}</div>
          {(r.manufacturer || r.model) && <div>{[r.manufacturer, r.model].filter(Boolean).join(' · ')}</div>}
          {r.note && <div className="mg-sub">“{r.note}”</div>}
          {r.search_query && r.search_query.toLowerCase() !== r.item.toLowerCase() && <div className="mg-sub">Searched: {r.search_query}</div>}
        </div>
      ),
    },
    { key: 'manufacturer', label: 'Manufacturer', hidden: true },
    { key: 'model', label: 'Model', hidden: true },
    { key: 'quantity', label: 'QTY', align: 'center' },
    { key: 'note', label: 'Note', hidden: true },
    { key: 'search_query', label: 'Searched', hidden: true },
    { key: 'username', label: 'Requested by', render: r => <div><div className="mg-strong">@{r.username}</div><div className="mg-sub" style={{ textTransform: 'capitalize' }}>{r.role}</div></div> },
    { key: 'email', label: 'Contact', render: r => <div><div>{r.email || '—'}</div><div className="mg-sub">{r.phone}</div></div> },
    { key: 'phone', label: 'Phone', hidden: true },
    { key: 'status', label: 'Status', render: r => <StatusPill status={r.status} /> },
    {
      key: 'actions', label: '', sortable: false, csv: false, align: 'right',
      render: r => (
        <div style={{ display: 'flex', gap: '0.4rem', justifyContent: 'flex-end' }}>
          {r.status === 'open' ? (
            <>
              <button className="mg-btn mg-btn-success" disabled={busy !== null} onClick={() => setStatus(r, 'found')}>Stock found</button>
              <button className="mg-btn mg-btn-ghost" disabled={busy !== null} onClick={() => setStatus(r, 'closed')}>Close</button>
            </>
          ) : (
            <button className="mg-btn mg-btn-ghost" disabled={busy !== null} onClick={() => setStatus(r, 'open')}>Reopen</button>
          )}
        </div>
      ),
    },
  ];

  return (
    <DataTable
      rows={requests}
      columns={columns}
      searchKeys={['item', 'manufacturer', 'model', 'note', 'search_query', 'username', 'email', 'phone']}
      statusOptions={['open', 'found', 'closed']}
      exportName="stock-requests"
      emptyText="No stock requests."
    />
  );
}
