import { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import Navbar from '../components/Navbar';
import { LineChart, BarChart, RankBars, Sparkline, SERIES } from '../components/MgmtCharts';
import { DataTable, StatusPill, termsColumn, termsFields, termsLogColumns, STATUS_META, fmtDate, fmtDateTime, fmtNum, fmtCompact, fmtPct, hoursSince, timeAgo, greeting, delta } from '../components/MgmtUI';
import SecondaryEmailField from '../components/SecondaryEmailField';
import ApprovalQueue, { APPROVAL_SLA_HOURS, buildApprovalQueue, reviewAccount } from '../components/ApprovalQueue';
import InactiveSellers from '../components/InactiveSellers';
import StockRequests from '../components/StockRequests';
import './ManagementDashboard.css';

const API = '/api';

// ─── Main page ───────────────────────────────────────────────────────────────────
export default function ManagementDashboard() {
  const { token, user } = useAuth();
  const [section, setSection] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [busy, setBusy] = useState(new Set());

  const [overview, setOverview] = useState(null);
  const [pendingSellers, setPendingSellers] = useState([]);
  const [pendingBuyers, setPendingBuyers] = useState([]);
  const [sellers, setSellers] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [inquiries, setInquiries] = useState([]);
  const [termsLog, setTermsLog] = useState([]);
  const [reactivationRequests, setReactivationRequests] = useState(0);
  const [openStockRequests, setOpenStockRequests] = useState(0);

  const [drawer, setDrawer] = useState(null); // { kind: 'seller' | 'buyer', record }

  const authH = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const fetchAll = useCallback(async (quiet = false) => {
    quiet ? setRefreshing(true) : setLoading(true);
    try {
      const [ov, ps, pb, s, b, inq, tl] = await Promise.all([
        axios.get(`${API}/management/overview`, authH),
        axios.get(`${API}/management/pending-sellers`, authH),
        axios.get(`${API}/management/pending-buyers`, authH),
        axios.get(`${API}/management/all-sellers`, authH),
        axios.get(`${API}/management/all-buyers`, authH),
        axios.get(`${API}/management/inquiries`, authH),
        axios.get(`${API}/management/terms-acceptances`, authH),
      ]);
      setOverview(ov.data);
      setPendingSellers(ps.data);
      setPendingBuyers(pb.data);
      setSellers(s.data);
      setBuyers(b.data);
      setInquiries(inq.data);
      setTermsLog(tl.data);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Failed to fetch management data:', err);
      toast.error('Failed to load dashboard data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [authH]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Approval queue — buyers and sellers in one list, oldest request first (FIFO review)
  const queue = useMemo(() => buildApprovalQueue(pendingSellers, pendingBuyers), [pendingSellers, pendingBuyers]);

  const overdueCount = queue.filter(i => hoursSince(i.created_at) > APPROVAL_SLA_HOURS).length;

  // ─── Actions ───────────────────────────────────────────────────────────────────
  // Decisions made from the account drawer (the queue handles its own)
  const reviewOne = async (kind, id, decision, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    const key = `${kind}:${id}`;
    setBusy(prev => new Set(prev).add(key));
    const ok = await reviewAccount({ kind, id, decision, authH });
    setBusy(prev => { const n = new Set(prev); n.delete(key); return n; });
    if (ok) {
      setDrawer(null);
      fetchAll(true);
    }
  };

  // ─── Column definitions ────────────────────────────────────────────────────────
  const sellerColumns = [
    { key: 'id', label: 'ID', render: s => <span className="mg-mono">Seller #{s.id}</span>, sortValue: s => s.id, csv: s => `Seller #${s.id}` },
    { key: 'company_name', label: 'Company', render: s => <div><div className="mg-strong">{s.company_name}</div><div className="mg-sub">@{s.username}</div></div> },
    { key: 'contact_person', label: 'Contact', render: s => <div><div>{s.contact_person}</div><div className="mg-sub">{s.email}</div>{s.secondary_email && <div className="mg-sub">{s.secondary_email}</div>}</div>, csv: s => `${s.contact_person} <${s.email}>${s.secondary_email ? `, <${s.secondary_email}>` : ''}` },
    { key: 'phone', label: 'Phone', sortable: false },
    { key: 'country', label: 'Country', render: s => [s.city, s.country].filter(Boolean).join(', ') || '—' },
    { key: 'product_count', label: 'Products', align: 'right', render: s => fmtNum(s.product_count) },
    { key: 'inquiry_count', label: 'Inquiries', align: 'right', render: s => fmtNum(s.inquiry_count) },
    termsColumn,
    { key: 'status', label: 'Status', render: s => <StatusPill status={s.status} /> },
    { key: 'created_at', label: 'Registered', render: s => fmtDate(s.created_at), sortValue: s => new Date(s.created_at).getTime(), csv: s => fmtDate(s.created_at) },
  ];

  const buyerColumns = [
    { key: 'id', label: 'ID', render: b => <span className="mg-mono">Buyer #{b.id}</span>, sortValue: b => b.id, csv: b => `Buyer #${b.id}` },
    { key: 'username', label: 'Buyer', render: b => <div><div className="mg-strong">@{b.username}{b.role === 'reseller' && <span className="mg-type" style={{ marginLeft: 6 }}>reseller</span>}</div><div className="mg-sub">{b.email}</div></div> },
    { key: 'email', label: 'Email', render: b => b.email },
    { key: 'phone', label: 'Phone', sortable: false },
    { key: 'country', label: 'Country', render: b => b.country || '—' },
    { key: 'ship_count', label: 'Vessels', align: 'right', render: b => fmtNum(b.ship_count) },
    { key: 'inquiry_count', label: 'Inquiries', align: 'right', render: b => fmtNum(b.inquiry_count) },
    termsColumn,
    { key: 'status', label: 'Status', render: b => <StatusPill status={b.status} /> },
    { key: 'created_at', label: 'Registered', render: b => fmtDate(b.created_at), sortValue: b => new Date(b.created_at).getTime(), csv: b => fmtDate(b.created_at) },
  ];

  const inquiryColumns = [
    { key: 'id', label: 'ID', render: i => <span className="mg-mono">#{i.id}</span>, sortValue: i => i.id },
    { key: 'product_name', label: 'Product', render: i => <div><div className="mg-strong">{i.product_name || 'Product removed'}</div><div className="mg-sub">{[i.brand, i.part_number].filter(Boolean).join(' · ') || '—'}</div></div> },
    { key: 'buyer_username', label: 'Buyer', render: i => <div><div>{i.buyer_username ? `@${i.buyer_username}` : '—'}</div><div className="mg-sub">Buyer #{i.buyer_id}</div></div> },
    { key: 'seller_company', label: 'Seller', render: i => <div><div>{i.seller_company || '—'}</div><div className="mg-sub">Seller #{i.provider_id}</div></div> },
    { key: 'destination_location', label: 'Destination', render: i => i.destination_location || '—' },
    { key: 'vessel_name', label: 'Vessel', render: i => i.vessel_name || '—' },
    { key: 'status', label: 'Status', render: i => <StatusPill status={i.status} /> },
    { key: 'created_at', label: 'Created', render: i => fmtDateTime(i.created_at), sortValue: i => new Date(i.created_at).getTime(), csv: i => fmtDateTime(i.created_at) },
  ];

  // ─── Render ────────────────────────────────────────────────────────────────────
  const nav = [
    { id: 'overview',  label: 'Overview' },
    { id: 'approvals', label: 'Approvals', badge: queue.length },
    { id: 'requests',  label: 'Stock Requests', badge: openStockRequests },
    { id: 'sellers',   label: 'Sellers',   count: sellers.length },
    { id: 'inactive',  label: 'Inactive Sellers', badge: reactivationRequests },
    { id: 'buyers',    label: 'Buyers',    count: buyers.length },
    { id: 'inquiries', label: 'Inquiries', count: inquiries.length },
    { id: 'terms',     label: 'T&C Acceptances', count: termsLog.length },
  ];

  if (loading) {
    return (
      <div className="mg-shell">
        <Navbar />
        <div className="mg-loading">
          <div className="spinner" style={{ width: '40px', height: '40px', borderWidth: '4px' }}></div>
          <p>Loading management console…</p>
        </div>
      </div>
    );
  }

  const ov = overview || {};
  const signupDelta = ov.signups30d ? delta(ov.signups30d.current, ov.signups30d.previous) : null;
  const inquiryDelta = ov.inquiries30d ? delta(ov.inquiries30d.current, ov.inquiries30d.previous) : null;
  const signupSpark = (ov.signupTrend || []).map(d => d.buyers + d.sellers);
  const inquirySpark = (ov.inquiryTrend || []).map(d => d.count);

  const kpis = [
    { label: 'Registered accounts', value: fmtNum((ov.sellers?.total || 0) + (ov.buyers?.total || 0)), sub: `${fmtNum(ov.sellers?.total)} sellers · ${fmtNum(ov.buyers?.total)} buyers`, delta: signupDelta, spark: signupSpark },
    { label: 'Awaiting approval', value: fmtNum(queue.length), sub: overdueCount ? `${overdueCount} past ${APPROVAL_SLA_HOURS}h SLA` : 'All within SLA', tone: queue.length ? 'warn' : null, action: queue.length ? () => setSection('approvals') : null },
    { label: 'Active sellers', value: fmtNum(ov.sellers?.approved), sub: `${fmtNum(ov.sellers?.rejected)} rejected` },
    { label: 'Catalogue', value: fmtNum(ov.catalog?.products), sub: `${fmtCompact(ov.catalog?.units)} units · $${fmtCompact(ov.catalog?.inventoryValue)} listed value` },
    { label: 'Inquiries (30d)', value: fmtNum(ov.inquiries30d?.current), sub: `${fmtNum(ov.inquiries?.total)} all-time`, delta: inquiryDelta, spark: inquirySpark },
    { label: 'Seller response rate', value: fmtPct(ov.responseRate), sub: `${fmtPct(ov.acceptanceRate)} of responses accepted` },
  ];

  const inquiryBreakdown = ['pending', 'accepted', 'rejected'].map(s => ({ status: STATUS_META[s].label, count: ov.inquiries?.[s] || 0, color: `var(--mg-status-${s})` }));

  const activityText = (a) => {
    if (a.type === 'buyer_registered') return <><strong>@{a.actor}</strong> registered as a buyer</>;
    if (a.type === 'seller_registered') return <><strong>{a.actor}</strong> registered as a seller</>;
    return <><strong>@{a.actor || 'buyer'}</strong> sent an inquiry for <strong>{a.detail}</strong></>;
  };
  const activityIcon = { buyer_registered: 'B', seller_registered: 'S', inquiry: 'E' };

  return (
    <div className="mg-shell">
      <Navbar />

      <div className="mg-layout">
        {/* ── Sidebar ── */}
        <aside className="mg-sidebar">
          <div className="mg-sidebar-title">Management Console</div>
          <nav>
            {nav.map(n => (
              <button key={n.id} className={`mg-nav ${section === n.id ? 'active' : ''}`} onClick={() => setSection(n.id)}>
                
                <span>{n.label}</span>
                {n.badge > 0 && <span className="mg-nav-badge">{n.badge}</span>}
                {n.count !== undefined && <span className="mg-nav-count">{fmtNum(n.count)}</span>}
              </button>
            ))}
          </nav>
          <div className="mg-sidebar-foot">
            <div className="mg-online"><span className="mg-online-dot" />{fmtNum(ov.onlineUsers)} users online now</div>
          </div>
        </aside>

        {/* ── Main ── */}
        <main className="mg-main">
          <header className="mg-header">
            <div>
              <div className="mg-eyebrow">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
              <h1 className="mg-title">
                {section === 'overview' ? `${greeting()}, ${user?.username || 'Manager'}` : nav.find(n => n.id === section)?.label}
              </h1>
              <p className="mg-subtitle">
                {section === 'overview' && 'Marketplace health, growth and activity at a glance.'}
                {section === 'approvals' && 'Review every new buyer and seller before they can access the marketplace.'}
                {section === 'requests' && 'Stock that buyers and resellers searched for but could not find.'}
                {section === 'sellers' && 'All registered seller companies, their catalogue and inquiry activity.'}
                {section === 'inactive' && 'Sellers frozen for inactivity and their reactivation requests, plus sellers who have been warned.'}
                {section === 'buyers' && 'All registered buyers, their fleet and purchasing activity.'}
                {section === 'inquiries' && 'Every purchase inquiry flowing through the marketplace.'}
                {section === 'terms' && 'Legal record of every Terms & Conditions acceptance — account, document version, exact time, IP address and device.'}
              </p>
            </div>
            <div className="mg-header-actions">
              {lastUpdated && <span className="mg-updated">Updated {lastUpdated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>}
              <button className="mg-btn mg-btn-ghost" onClick={() => fetchAll(true)} disabled={refreshing}>
                {refreshing ? 'Refreshing…' : '↻ Refresh'}
              </button>
            </div>
          </header>

          {/* ══ OVERVIEW ══ */}
          {section === 'overview' && (
            <>
              {queue.length > 0 && (
                <div className={`mg-alert ${overdueCount ? 'mg-alert-danger' : ''}`}>
                  <span className="mg-alert-icon" aria-hidden="true">{overdueCount ? '!' : 'i'}</span>
                  <div>
                    <strong>{queue.length} account{queue.length > 1 ? 's' : ''} awaiting your approval</strong>
                    <span> — {pendingSellers.length} seller{pendingSellers.length !== 1 ? 's' : ''}, {pendingBuyers.length} buyer{pendingBuyers.length !== 1 ? 's' : ''}{overdueCount ? `. ${overdueCount} waiting longer than ${APPROVAL_SLA_HOURS} hours.` : '.'}</span>
                  </div>
                  <button className="mg-btn mg-btn-primary" onClick={() => setSection('approvals')}>Review queue</button>
                </div>
              )}

              {openStockRequests > 0 && (
                <div className="mg-alert">
                  <span className="mg-alert-icon" aria-hidden="true">i</span>
                  <div><strong>{openStockRequests} new stock request{openStockRequests > 1 ? 's' : ''}</strong><span> — stock that buyers and resellers could not find.</span></div>
                  <button className="mg-btn mg-btn-primary" onClick={() => setSection('requests')}>View requests</button>
                </div>
              )}

              <section className="mg-kpis">
                {kpis.map(k => (
                  <div key={k.label} className={`mg-card mg-kpi ${k.tone ? `mg-kpi-${k.tone}` : ''} ${k.action ? 'clickable' : ''}`} onClick={k.action || undefined}>
                    <div className="mg-kpi-label">{k.label}</div>
                    <div className="mg-kpi-value">{k.value}</div>
                    {k.delta && <div className={`mg-delta mg-delta-${k.delta.dir}`}>{k.delta.dir === 'up' ? '▲' : k.delta.dir === 'down' ? '▼' : '•'} {k.delta.text}</div>}
                    <div className="mg-kpi-sub">{k.sub}</div>
                    {k.spark && <div className="mg-kpi-spark"><Sparkline values={k.spark} /></div>}
                  </div>
                ))}
              </section>

              <section className="mg-grid mg-grid-2-1">
                <div className="mg-card">
                  <div className="mg-card-head"><h3>New registrations</h3><span className="mg-card-meta">Last 30 days</span></div>
                  <LineChart
                    data={ov.signupTrend || []}
                    series={[{ key: 'buyers', label: 'Buyers', color: SERIES[0] }, { key: 'sellers', label: 'Sellers', color: SERIES[1] }]}
                  />
                </div>
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Inquiry pipeline</h3><span className="mg-card-meta">All-time · {fmtNum(ov.inquiries?.total)}</span></div>
                  <RankBars items={inquiryBreakdown} labelKey="status" />
                  <div className="mg-stat-pair">
                    <div><span className="mg-stat-num">{fmtPct(ov.responseRate)}</span><span className="mg-stat-label">Responded</span></div>
                    <div><span className="mg-stat-num">{fmtPct(ov.acceptanceRate)}</span><span className="mg-stat-label">Accepted</span></div>
                  </div>
                </div>
              </section>

              <section className="mg-grid mg-grid-2-1">
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Inquiry volume</h3><span className="mg-card-meta">Daily · last 30 days</span></div>
                  <BarChart data={ov.inquiryTrend || []} label="Inquiries" />
                </div>
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Approval queue</h3><button className="mg-link" onClick={() => setSection('approvals')}>View all →</button></div>
                  {queue.length === 0 ? (
                    <div className="mg-empty-sm">All caught up — no pending accounts.</div>
                  ) : (
                    <ul className="mg-mini-list">
                      {queue.slice(0, 5).map(item => (
                        <li key={item.key}>
                          <span className="mg-avatar" aria-hidden="true">{item.kind === 'seller' ? 'S' : item.record?.role === 'reseller' ? 'R' : 'B'}</span>
                          <div className="mg-mini-main">
                            <div className="mg-strong">{item.name}</div>
                            <div className="mg-sub">{item.kind === 'seller' ? 'Seller' : item.record?.role === 'reseller' ? 'Reseller' : 'Buyer'} · {timeAgo(item.created_at)}</div>
                          </div>
                          <div className="mg-mini-actions">
                            <button className="mg-icon-btn mg-icon-reject" title="Reject" disabled={busy.has(item.key)} onClick={() => reviewOne(item.kind, item.id, 'reject', `Reject ${item.name}?`)}>✕</button>
                            <button className="mg-icon-btn mg-icon-approve" title="Approve" disabled={busy.has(item.key)} onClick={() => reviewOne(item.kind, item.id, 'approve')}>✓</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              <section className="mg-grid mg-grid-3">
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Top sellers</h3><span className="mg-card-meta">By inquiries</span></div>
                  {(ov.topSellers || []).length === 0 ? <div className="mg-empty-sm">No approved sellers yet</div> : (
                    <table className="mg-table mg-table-compact">
                      <thead><tr><th>Company</th><th style={{ textAlign: 'right' }}>Products</th><th style={{ textAlign: 'right' }}>Inquiries</th></tr></thead>
                      <tbody>
                        {ov.topSellers.map(s => (
                          <tr key={s.id}>
                            <td><div className="mg-strong">{s.company_name}</div><div className="mg-sub">{s.country || '—'}</div></td>
                            <td style={{ textAlign: 'right' }}>{fmtNum(s.product_count)}</td>
                            <td style={{ textAlign: 'right' }}>{fmtNum(s.inquiry_count)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Top markets</h3><span className="mg-card-meta">Accounts by country</span></div>
                  <RankBars items={ov.topCountries || []} labelKey="country" />
                </div>
                <div className="mg-card">
                  <div className="mg-card-head"><h3>Catalogue mix</h3><span className="mg-card-meta">Products by category</span></div>
                  <RankBars items={ov.topCategories || []} labelKey="category" />
                </div>
              </section>

              <section className="mg-card">
                <div className="mg-card-head"><h3>Recent activity</h3><span className="mg-card-meta">Latest events across the marketplace</span></div>
                {(ov.recentActivity || []).length === 0 ? <div className="mg-empty-sm">No activity yet</div> : (
                  <ul className="mg-feed">
                    {ov.recentActivity.map((a, i) => (
                      <li key={i}>
                        <span className="mg-avatar" aria-hidden="true">{activityIcon[a.type]}</span>
                        <div className="mg-feed-text">{activityText(a)}</div>
                        {a.status && <StatusPill status={a.status} />}
                        <span className="mg-feed-time">{timeAgo(a.at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}

          {/* ══ APPROVALS ══ */}
          {section === 'approvals' && (
            <ApprovalQueue
              pendingSellers={pendingSellers}
              pendingBuyers={pendingBuyers}
              authH={authH}
              onOpen={(item) => setDrawer({ kind: item.kind, record: item.record })}
              onChanged={() => fetchAll(true)}
            />
          )}

          {/* ══ DIRECTORIES ══ */}
          {/* Kept mounted so new stock requests are announced on every page */}
          <div style={{ display: section === 'requests' ? 'block' : 'none' }}>
            <StockRequests authH={authH} onCountChange={setOpenStockRequests} refreshKey={lastUpdated} />
          </div>

          {/* Kept mounted so the sidebar badge shows pending reactivation requests */}
          <div style={{ display: section === 'inactive' ? 'block' : 'none' }}>
            <InactiveSellers authH={authH} onCountChange={setReactivationRequests} />
          </div>

          {section === 'sellers' && (
            <DataTable
              rows={sellers}
              columns={sellerColumns}
              searchKeys={[s => `Seller #${s.id}`, 'company_name', 'username', 'contact_person', 'email', 'secondary_email', 'phone', 'country', 'city']}
              statusOptions={['approved', 'pending', 'rejected']}
              onRowClick={(r) => setDrawer({ kind: 'seller', record: r })}
              exportName="sellers"
              emptyText="No sellers match your filters."
            />
          )}

          {section === 'buyers' && (
            <DataTable
              rows={buyers}
              columns={buyerColumns}
              searchKeys={[b => `Buyer #${b.id}`, 'username', 'email', 'phone', 'country']}
              statusOptions={['approved', 'pending', 'rejected']}
              onRowClick={(r) => setDrawer({ kind: 'buyer', record: r })}
              exportName="buyers"
              emptyText="No buyers match your filters."
            />
          )}

          {section === 'terms' && (
            <DataTable
              rows={termsLog}
              columns={termsLogColumns}
              searchKeys={['username', 'email', 'company_name', 'terms_version', 'ip_address', 'role']}
              statusKey="role"
              statusOptions={['buyer', 'seller']}
              defaultSort="accepted_at"
              exportName="terms-acceptances"
              emptyText="No acceptances recorded yet. New registrations will appear here."
            />
          )}

          {section === 'inquiries' && (
            <DataTable
              rows={inquiries}
              columns={inquiryColumns}
              searchKeys={[i => `Buyer #${i.buyer_id}`, i => `Seller #${i.provider_id}`, 'id', 'product_name', 'part_number', 'brand', 'buyer_username', 'seller_company', 'destination_location', 'vessel_name']}
              statusOptions={['pending', 'accepted', 'rejected']}
              exportName="inquiries"
              emptyText="No inquiries yet."
            />
          )}
        </main>
      </div>

      {/* ── Detail drawer ── */}
      {drawer && (
        <AccountDrawer
          kind={drawer.kind}
          record={drawer.record}
          busy={busy.has(`${drawer.kind}:${drawer.record.id}`)}
          authH={authH}
          onSecondaryEmailSaved={(email) => {
            const id = drawer.record.id;
            setSellers(prev => prev.map(s => s.id === id ? { ...s, secondary_email: email } : s));
            setPendingSellers(prev => prev.map(s => s.id === id ? { ...s, secondary_email: email } : s));
            setDrawer(d => d && { ...d, record: { ...d.record, secondary_email: email } });
          }}
          onClose={() => setDrawer(null)}
          onDecision={(decision, confirmText) => reviewOne(drawer.kind, drawer.record.id, decision, confirmText)}
        />
      )}
    </div>
  );
}

function AccountDrawer({ kind, record: r, busy, authH, onSecondaryEmailSaved, onClose, onDecision }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const name = kind === 'seller' ? r.company_name : `@${r.username}`;
  const fields = kind === 'seller'
    ? [
        ['Username', `@${r.username}`], ['Contact person', r.contact_person], ['Primary email', r.email],
        ['Secondary email', <SecondaryEmailField sellerId={r.id} value={r.secondary_email} authH={authH} onSaved={onSecondaryEmailSaved} />],
        ['Phone', r.phone],
        ['Company type', r.description], ['Address', r.address], ['City', r.city], ['Country', r.country],
        ['Payment mode', r.payment_mode], ['Products listed', r.product_count], ['Inquiries received', r.inquiry_count],
        ['Registered', fmtDateTime(r.created_at)], ['Last reviewed', fmtDateTime(r.reviewed_at)],
        ...termsFields(r),
      ]
    : [
        ['Username', `@${r.username}`], ['Email', r.email], ['Phone', r.phone], ['Country', r.country],
        ['Vessels', r.ship_count], ['Primary vessel', r.ship_name], ['Vessel type', r.ship_type], ['IMO number', r.imo_number],
        ['Inquiries sent', r.inquiry_count], ['Registered', fmtDateTime(r.created_at)], ['Last reviewed', fmtDateTime(r.reviewed_at)],
        ...termsFields(r),
      ];

  return (
    <div className="mg-drawer-backdrop" onClick={onClose}>
      <aside className="mg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${name} details`}>
        <div className="mg-drawer-head">
          <div>
            <div className="mg-eyebrow">{kind === 'seller' ? 'Seller account' : 'Buyer account'}</div>
            <h2>{name}</h2>
            {r.status && <StatusPill status={r.status} />}
          </div>
          <button className="mg-icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <dl className="mg-dl">
          {fields.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value === null || value === undefined || value === '' ? '—' : value}</dd></div>
          ))}
        </dl>

        <div className="mg-drawer-actions">
          {r.status === 'pending' && (
            <>
              <button className="mg-btn mg-btn-danger" disabled={busy} onClick={() => onDecision('reject', `Reject ${name}? They will be notified by email.`)}>Reject</button>
              <button className="mg-btn mg-btn-success" disabled={busy} onClick={() => onDecision('approve')}>Approve account</button>
            </>
          )}
          {r.status === 'approved' && (
            <button className="mg-btn mg-btn-danger" disabled={busy} onClick={() => onDecision('reject', `Revoke access for ${name}? They will be signed out immediately and notified by email.`)}>Revoke access</button>
          )}
          {r.status === 'rejected' && (
            <button className="mg-btn mg-btn-success" disabled={busy} onClick={() => onDecision('approve', `Reinstate ${name}? They will be able to sign in again.`)}>Reinstate account</button>
          )}
        </div>
      </aside>
    </div>
  );
}
