import { useState, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import { Link } from 'react-router-dom';
import { groupInquiries, INQUIRY_RETENTION_DAYS } from '../utils/bulkInquiries';

const API = '/api';

const getExpiryInfo = (createdAt) => {
  const created = new Date(createdAt).getTime();
  const expiresAt = created + INQUIRY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const diffMs = expiresAt - now;

  if (diffMs <= 0) {
    return { text: 'Expiring today', isUrgent: true };
  }

  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 1) {
    return { text: `${diffDays} days left`, isUrgent: false };
  } else if (diffDays === 1) {
    return { text: `1 day left`, isUrgent: true };
  } else if (diffHours > 1) {
    return { text: `${diffHours} hours left`, isUrgent: true };
  } else {
    return { text: `< 1 hour left`, isUrgent: true };
  }
};

export default function BuyerInquiries() {
  const { user, token } = useAuth();
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [selectedInquiry, setSelectedInquiry] = useState(null);
  const [emailData, setEmailData] = useState({ cc: '', bcc: '', subject: '', body: '' });
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [sending, setSending] = useState(false);

  const openComposeModal = (item) => {
    setSelectedInquiry(item);
    const isSent = item.category === 'sent' || item.item_type === 'inquiry';

    if (isSent) {
      const subject = item.items
        ? `Follow-up on Bulk Inquiry [Ref #${item.mail_ref}]: ${item.items.length} Item${item.items.length === 1 ? '' : 's'}`
        : `Follow-up on Inquiry${item.mail_ref ? ` [Ref #${item.mail_ref}]` : ''} for ${item.product_name}`;
      const products = item.items
        ? `Reference No.: #${item.mail_ref}\n${item.items.map((p, idx) => `${idx + 1}. ${p.product_name || p.category || 'Product'} (Part Number: ${p.part_number || 'N/A'})`).join('\n')}`
        : `${item.mail_ref ? `Reference No.: #${item.mail_ref}\n` : ''}Product: ${item.product_name}\nPart Number: ${item.part_number || 'N/A'}`;
      const body = `Hello ${item.company_name},\n\nI am writing to follow up on my inquiry.\n\n--- REQUEST DETAILS ---\n${products}\nRequired Destination: ${item.destination_location || 'N/A'}${item.eta ? `\nETA: ${item.eta}` : ''}\n\nPlease let me know what further information or documentation is required from my side to finalize this booking.\n\nBest regards,\n${item.buyer_name || 'Marine Market Buyer'}`;
      
      setShowCc(!!item.cc);
      setShowBcc(!!item.bcc);
      setEmailData({
        cc: item.cc || '',
        bcc: item.bcc || '',
        subject,
        body
      });
    } else {
      // Searched product initial inquiry email
      const subject = `Purchase Inquiry: ${item.product_name} — MarineStockHub Marketplace`;
      const body = `Dear ${item.company_name},\n\nI am interested in purchasing the following listed product:\n\n- Product: ${item.product_name}\n- Brand: ${item.brand || 'N/A'}\n- Model: ${item.model_number || 'N/A'}\n- Part Number: ${item.part_number || 'N/A'}\n\nPlease let me know if you can fulfill this request and provide a price quote.\n\nBest regards,\n${item.buyer_name || 'Buyer'}`;
      
      setShowCc(false);
      setShowBcc(false);
      setEmailData({
        cc: '',
        bcc: '',
        subject,
        body
      });
    }

    setShowComposeModal(true);
  };

  const handleSendEmail = async () => {
    if (!selectedInquiry || sending) return;
    setSending(true);
    try {
      // Mailed by the server: the seller's address is masked here
      const res = await axios.post(`${API}/buyer/inquiries/message`, {
        item_type: selectedInquiry.item_type,
        item_id: selectedInquiry.id,
        subject: emailData.subject,
        body: emailData.body,
        cc: emailData.cc,
        bcc: emailData.bcc,
      }, { headers: { Authorization: `Bearer ${token}` } });
      toast.success(`Email sent to ${selectedInquiry.company_name}.${res.data?.mailRef ? ` Reference No. #${res.data.mailRef}.` : ''}${res.data?.charged ? ` ₹${res.data.charged} deducted from your wallet (balance ₹${res.data.walletBalance}).` : ''}`);
      setShowComposeModal(false);
    } catch (err) {
      toast.error(err.response?.data?.error || 'The email could not be sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    fetchInquiries();
  }, []);

  const fetchInquiries = async () => {
    try {
      const res = await axios.get(`${API}/buyer/inquiries`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setInquiries(groupInquiries(res.data)); // products of one bulk mail are shown as one inquiry
    } catch (err) {
      console.error('Failed to fetch inquiries:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Navbar />

      <div className="dashboard-container">
        <div className="dashboard-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h1>My Recents</h1>
            <p>Track your searched products and sent inquiries. Records are automatically retained for <strong>{INQUIRY_RETENTION_DAYS} days</strong>.</p>
          </div>
          <Link to="/dashboard" className="btn btn-secondary">
            ← Back to Search
          </Link>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <div className="spinner" style={{ margin: '0 auto', width: '40px', height: '40px' }}></div>
          </div>
        ) : inquiries.length === 0 ? (
          <div className="glass-card empty-state">
            <h3>No recent activity</h3>
            <p>You have no recent searches or sent inquiries from the last {INQUIRY_RETENTION_DAYS} days. Search for products to view details and contact sellers.</p>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {inquiries.map(item => {
              const expiry = getExpiryInfo(item.created_at);
              const isSent = item.category === 'sent' || item.item_type === 'inquiry';
              return (
                <div key={`${item.category}-${item.id}`} className="glass-card inquiry-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1.5rem', padding: '1.25rem 1.5rem', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: '280px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--text-primary)', fontFamily: "'Outfit', sans-serif" }}>{item.items ? `Bulk Inquiry: ${item.items.length} item${item.items.length === 1 ? '' : 's'}` : item.product_name}</h3>
                      <span style={{ fontSize: '0.82rem', fontFamily: 'monospace', color: 'var(--text-secondary)', background: 'rgba(37,99,235,0.06)', padding: '0.15rem 0.4rem', borderRadius: '4px', border: '1px solid rgba(37,99,235,0.1)' }}>
                        {item.items ? `Ref #${item.mail_ref}` : `${item.mail_ref ? `Ref #${item.mail_ref} · ` : ''}Part #: ${item.part_number || 'N/A'}`}
                      </span>
                      <span style={{
                        fontSize: '0.78rem',
                        fontWeight: '600',
                        padding: '0.2rem 0.55rem',
                        borderRadius: '12px',
                        background: isSent ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)',
                        color: isSent ? '#059669' : '#2563eb',
                        border: `1px solid ${isSent ? 'rgba(16, 185, 129, 0.25)' : 'rgba(59, 130, 246, 0.25)'}`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem'
                      }}>
                        {isSent ? 'Sent on' : 'Searched on'}: {new Date(item.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                      </span>
                      <span style={{
                        fontSize: '0.78rem',
                        fontWeight: '600',
                        padding: '0.2rem 0.55rem',
                        borderRadius: '12px',
                        background: expiry.isUrgent ? 'rgba(239, 68, 68, 0.1)' : 'rgba(245, 158, 11, 0.1)',
                        color: expiry.isUrgent ? '#dc2626' : '#d97706',
                        border: `1px solid ${expiry.isUrgent ? 'rgba(239, 68, 68, 0.25)' : 'rgba(245, 158, 11, 0.25)'}`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem'
                      }}>
                        {expiry.text}
                      </span>
                    </div>
                    
                    {item.items && (
                      <ol style={{ margin: '0.6rem 0 0', paddingLeft: '1.25rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                        {item.items.map(p => (
                          <li key={p.id} style={{ margin: '0.2rem 0' }}>
                            <strong style={{ color: 'var(--text-primary)' }}>{p.product_name || p.category || 'Product'}</strong>
                            {[p.brand, p.model_number].some(Boolean) && ` — ${[p.brand, p.model_number].filter(Boolean).join(' / ')}`}
                            {` · Part #: ${p.part_number || 'N/A'}`}
                          </li>
                        ))}
                      </ol>
                    )}

                    <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                        <strong>Seller:</strong> {item.company_name}
                      </div>
                      {isSent ? (
                        <>
                          {item.destination_location && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>Destination:</strong> {item.destination_location}
                            </div>
                          )}
                          {item.vessel_name && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>Vessel (only you see this):</strong> {item.vessel_name}
                            </div>
                          )}
                          {item.eta && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>ETA:</strong> {item.eta}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          {item.brand && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>Brand:</strong> {item.brand}
                            </div>
                          )}
                          {item.model_number && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>Model:</strong> {item.model_number}
                            </div>
                          )}
                          {item.product_location && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              <strong>Location:</strong> {item.product_location}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="inquiry-actions" style={{ minWidth: '160px' }}>
                    <button 
                      type="button"
                      onClick={() => openComposeModal(item)}
                      className="btn btn-primary"
                      style={{ textDecoration: 'none', textAlign: 'center', padding: '0.55rem 1rem', border: 'none', cursor: 'pointer', display: 'block', width: '100%' }}
                    >
                      {isSent ? 'Follow up mail' : 'Email Seller'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ═══ EMAIL COMPOSER MODAL ═══ */}
      {showComposeModal && selectedInquiry && (
        <div style={{ position:'fixed', inset:0, zIndex:1000, background:'rgba(0,0,0,0.45)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', animation:'fadeIn 0.2s' }}
             onClick={() => setShowComposeModal(false)}>
          <div style={{ 
            background: 'white', 
            borderRadius: '12px 12px 0 0', 
            boxShadow: '0 12px 32px rgba(0,0,0,0.15), 0 4px 8px rgba(0,0,0,0.1)', 
            width: 600, 
            maxWidth: '94vw', 
            height: '500px', 
            display: 'flex', 
            flexDirection: 'column', 
            overflow: 'hidden', 
            fontFamily: 'Arial, sans-serif',
            color: '#1f1f1f',
            border: '1px solid #ccc',
          }} onClick={e => e.stopPropagation()}>

            {/* Header: light gray/blueish background, "New Message" on left, controls on right */}
            <div style={{ 
              background: '#f2f6fc', 
              padding: '10px 16px', 
              display: 'flex', 
              justifyContent: 'space-between', 
              alignItems: 'center',
              userSelect: 'none',
              borderBottom: '1px solid rgba(0,0,0,0.05)'
            }}>
              <span style={{ fontSize: '14px', fontWeight: '500', color: '#1f1f1f' }}>New Message</span>
              <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                <span style={{ cursor: 'pointer', fontSize: '16px', color: '#5f6368' }}>−</span>
                <span style={{ cursor: 'pointer', fontSize: '14px', color: '#5f6368' }}>⤢</span>
                <span onClick={() => setShowComposeModal(false)} style={{ cursor: 'pointer', fontSize: '16px', color: '#5f6368', fontWeight: 'bold' }}>✕</span>
              </div>
            </div>

            {/* Form Fields container */}
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflowY: 'auto', background: '#fff' }}>
              
              {/* To field row */}
              <div style={{ 
                display: 'flex', 
                alignItems: 'center', 
                padding: '8px 16px', 
                borderBottom: '1px solid #f2f2f2',
                position: 'relative'
              }}>
                <span style={{ width: '40px', color: '#5f6368', fontSize: '14px' }}>To</span>
                <input 
                  style={{ 
                    flex: 1, 
                    border: 'none', 
                    outline: 'none', 
                    fontSize: '14px', 
                    color: '#202124',
                    background: 'transparent',
                    width: '100%'
                  }} 
                  value={`${selectedInquiry.company_name} <${selectedInquiry.provider_email}>${selectedInquiry.provider_secondary_email ? `, <${selectedInquiry.provider_secondary_email}>` : ''}`} 
                  disabled 
                />
                <div style={{ display: 'flex', gap: '8px', fontSize: '13px', color: '#5f6368', userSelect: 'none' }}>
                  {!showCc && (
                    <span 
                      style={{ cursor: 'pointer', transition: 'color 0.15s' }}
                      onClick={() => setShowCc(true)}
                      onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                      onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
                    >
                      Cc
                    </span>
                  )}
                  {!showBcc && (
                    <span 
                      style={{ cursor: 'pointer', transition: 'color 0.15s' }}
                      onClick={() => setShowBcc(true)}
                      onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                      onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
                    >
                      Bcc
                    </span>
                  )}
                </div>
              </div>

              {/* CC field row */}
              {showCc && (
                <div style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  padding: '8px 16px', 
                  borderBottom: '1px solid #f2f2f2'
                }}>
                  <span style={{ width: '40px', color: '#5f6368', fontSize: '14px' }}>Cc</span>
                  <input 
                    style={{ 
                      flex: 1, 
                      border: 'none', 
                      outline: 'none', 
                      fontSize: '14px', 
                      color: '#202124',
                      width: '100%'
                    }} 
                    placeholder="Cc email address"
                    value={emailData.cc} 
                    onChange={e => setEmailData(prev => ({ ...prev, cc: e.target.value }))} 
                  />
                  <span 
                    onClick={() => setShowCc(false)} 
                    style={{ cursor: 'pointer', color: '#bdc1c6', fontSize: '14px', marginLeft: '6px' }}
                  >
                    ✕
                  </span>
                </div>
              )}

              {/* BCC field row */}
              {showBcc && (
                <div style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  padding: '8px 16px', 
                  borderBottom: '1px solid #f2f2f2'
                }}>
                  <span style={{ width: '40px', color: '#5f6368', fontSize: '14px' }}>Bcc</span>
                  <input 
                    style={{ 
                      flex: 1, 
                      border: 'none', 
                      outline: 'none', 
                      fontSize: '14px', 
                      color: '#202124',
                      width: '100%'
                    }} 
                    placeholder="Bcc email address"
                    value={emailData.bcc} 
                    onChange={e => setEmailData(prev => ({ ...prev, bcc: e.target.value }))} 
                  />
                  <span 
                    onClick={() => setShowBcc(false)} 
                    style={{ cursor: 'pointer', color: '#bdc1c6', fontSize: '14px', marginLeft: '6px' }}
                  >
                    ✕
                  </span>
                </div>
              )}

              {/* Subject field row */}
              <div style={{ 
                display: 'flex', 
                alignItems: 'center', 
                padding: '8px 16px', 
                borderBottom: '1px solid #f2f2f2'
              }}>
                <input 
                  style={{ 
                    flex: 1, 
                    border: 'none', 
                    outline: 'none', 
                    fontSize: '14px', 
                    color: '#202124',
                    width: '100%'
                  }} 
                  placeholder="Subject"
                  value={emailData.subject} 
                  onChange={e => setEmailData(prev => ({ ...prev, subject: e.target.value }))} 
                />
              </div>

              {/* Message Body Field */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '16px' }}>
                <textarea 
                  style={{ 
                    width: '100%', 
                    flex: 1, 
                    border: 'none', 
                    outline: 'none', 
                    resize: 'none',
                    fontSize: '14px', 
                    fontFamily: 'Arial, sans-serif',
                    lineHeight: '1.5',
                    color: '#202124',
                    background: '#fff'
                  }} 
                  placeholder="Say something..."
                  value={emailData.body} 
                  onChange={e => setEmailData(prev => ({ ...prev, body: e.target.value }))} 
                />
              </div>

            </div>

            {/* Footer Toolbar: Send button & icons */}
            <div style={{ 
              padding: '12px 16px', 
              background: '#fff', 
              borderTop: '1px solid #f2f2f2',
              display: 'flex', 
              justifyContent: 'space-between', 
              alignItems: 'center' 
            }}>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                {/* Blue pill Send button */}
                <button
                  type="button"
                  onClick={handleSendEmail}
                  disabled={sending}
                  style={{
                    background: '#0b57d0',
                    border: 'none',
                    borderRadius: '24px',
                    color: '#fff',
                    padding: '10px 24px',
                    fontSize: '14px',
                    fontWeight: '500',
                    cursor: sending ? 'default' : 'pointer',
                    opacity: sending ? 0.7 : 1,
                  }}
                >
                  {sending ? 'Sending…' : 'Send'}
                </button>
                {user?.role === 'reseller' && selectedInquiry.item_type === 'search' && (
                  <span style={{ fontSize: '12px', color: '#5f6368' }}>The enquiry price will be deducted from your wallet.</span>
                )}

                {/* Toolbar icons matching Gmail */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#444746' }}>
                </div>
              </div>

              {/* Trash icon */}
              <button 
                onClick={() => setShowComposeModal(false)}
                style={{ 
                  background: 'none',
                  border: 'none',
                  color: '#444746',
                  fontSize: '13px',
                  cursor: 'pointer',
                  padding: '6px 10px',
                  borderRadius: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#f2f2f2'}
                onMouseLeave={e => e.currentTarget.style.background = 'none'}
                title="Discard draft"
              >
                Discard
              </button>

            </div>

          </div>
        </div>
      )}
    </>
  );
}
