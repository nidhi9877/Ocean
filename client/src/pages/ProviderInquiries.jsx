import { useState, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import { Link } from 'react-router-dom';
import { groupInquiries, quoteParts, sellerFollowUp } from '../utils/bulkInquiries';

const API = '/api';

const itemCell = { padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left', verticalAlign: 'top' };

// Items of one bulk inquiry; with onCost it gets the Unit Cost column for the seller to fill in
function BulkItemsTable({ items, costs, onCost }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
        <thead>
          <tr style={{ background: '#f1f5f9', color: '#0f2942' }}>
            {['#', 'Product', 'Equipment', 'Brand / Model', 'Part No.', 'Condition', 'Stock', ...(onCost ? ['Unit Cost'] : [])].map(h => (
              <th key={h} style={itemCell}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id}>
              <td style={itemCell}>{idx + 1}</td>
              <td style={{ ...itemCell, fontWeight: 600 }}>{item.product_name || item.category || 'Product'}</td>
              <td style={itemCell}>{item.category || 'N/A'}</td>
              <td style={itemCell}>{[item.brand, item.model_number].filter(Boolean).join(' / ') || 'N/A'}</td>
              <td style={itemCell}>{item.part_number || 'N/A'}</td>
              <td style={itemCell}>{item.equipment_condition || 'N/A'}</td>
              <td style={itemCell}>{item.quantity ?? 'N/A'}</td>
              {onCost && (
                <td style={{ ...itemCell, minWidth: 110 }}>
                  <input
                    type="text"
                    aria-label={`Unit cost for ${item.product_name || `item ${idx + 1}`}`}
                    placeholder="e.g. USD 500"
                    value={costs[item.id] || ''}
                    onChange={e => onCost(item.id, e.target.value)}
                    style={{ width: '100%', padding: '4px 6px', border: '1px solid #94a3b8', borderRadius: '4px', fontSize: '13px', color: '#202124', background: '#fff' }}
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProviderInquiries() {
  const { token } = useAuth();
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [selectedInquiry, setSelectedInquiry] = useState(null);
  const [emailData, setEmailData] = useState({ cc: '', bcc: '', subject: '', intro: '', closing: '', body: '' });
  const [composeMode, setComposeMode] = useState('quotation'); // or 'followup'
  const [costs, setCosts] = useState({}); // unit cost typed per inquiry id (bulk quotation)
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [sending, setSending] = useState(false);

  // A single-product inquiry is handled as one with a single item
  const openComposeModal = (row, mode) => {
    const inquiry = row.items ? row : { ...row, items: [row] };
    setSelectedInquiry(inquiry);
    setComposeMode(mode);
    setCosts({});
    setShowCc(!!inquiry.cc);
    setShowBcc(false);
    setEmailData({
      cc: inquiry.cc || '', bcc: '', intro: '', closing: '', body: '',
      ...(mode === 'followup' ? sellerFollowUp(inquiry) : quoteParts(inquiry)),
    });
    setShowComposeModal(true);
  };

  // Mailed by the server, so MarineStockHub keeps a copy and quotations keep their table layout
  const handleSend = async () => {
    if (!selectedInquiry || sending) return;
    const { items } = selectedInquiry;
    const isFollowUp = composeMode === 'followup';
    if (!isFollowUp) {
      const missing = items.filter(item => !costs[item.id]?.trim()).length;
      if (missing === items.length) {
        toast.error(`Please enter a unit cost${items.length === 1 ? '' : ' for at least one item'}.`);
        return;
      }
      if (missing > 0 && !window.confirm(`${missing} item${missing === 1 ? ' has' : 's have'} no unit cost and will show "To be confirmed". Send anyway?`)) return;
    }
    setSending(true);
    try {
      await axios.post(`${API}/seller/inquiries/${isFollowUp ? 'message' : 'quotation'}`, {
        inquiry_id: selectedInquiry.id,
        subject: emailData.subject,
        cc: emailData.cc,
        bcc: emailData.bcc,
        ...(isFollowUp
          ? { body: emailData.body }
          : { mail_ref: selectedInquiry.mail_ref, intro: emailData.intro, closing: emailData.closing, costs }),
      }, { headers: { Authorization: `Bearer ${token}` } });
      toast.success(`${isFollowUp ? 'Follow-up' : 'Quotation'} sent to ${selectedInquiry.buyer_name}.`);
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
      const res = await axios.get(`${API}/seller/inquiries`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setInquiries(groupInquiries(res.data));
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
            <h1>Incoming Inquiries</h1>
            <p>Review and respond to messages from interested buyers.</p>
          </div>
          <Link to="/seller/dashboard" className="btn btn-secondary">
            ← Back to Dashboard
          </Link>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <div className="spinner" style={{ margin: '0 auto', width: '40px', height: '40px' }}></div>
          </div>
        ) : inquiries.length === 0 ? (
          <div className="glass-card empty-state">
            <h3>No inquiries yet</h3>
            <p>When buyers send inquiries for your products, they will appear here.</p>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {inquiries.map(inquiry => (
              <div key={inquiry.id} className="glass-card inquiry-card" style={{ flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '300px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                    <h3 style={{ margin: 0, color: 'var(--text-primary)', fontFamily: "'Outfit', sans-serif" }}>{inquiry.items ? `Bulk Inquiry: ${inquiry.items.length} item${inquiry.items.length === 1 ? '' : 's'}` : inquiry.product_name}</h3>
                    {inquiry.mail_ref && (
                      <span style={{ fontSize: '0.8rem', fontFamily: 'monospace', color: 'var(--text-secondary)' }}>Ref #{inquiry.mail_ref}</span>
                    )}
                  </div>

                  {inquiry.items && <BulkItemsTable items={inquiry.items} />}
                  
                  <div className="inquiry-details">
                    <div>
                      <div className="inquiry-section-label">Buyer Details</div>
                      <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Buyer:</strong> {inquiry.buyer_name}</p>
                      <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Ship Type:</strong> {inquiry.ship_type || 'N/A'}</p>
                    </div>
                    <div>
                      <div className="inquiry-section-label">Request Details</div>
                      <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Destination:</strong> {inquiry.destination_location}</p>
                      {inquiry.items ? (
                        <>
                          <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>ETA / ETD:</strong> {inquiry.eta || 'N/A'} / {inquiry.etd || 'N/A'}</p>
                          <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Min. Qty Required:</strong> {inquiry.required_quantity || 'N/A'}</p>
                        </>
                      ) : (
                        <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Part #:</strong> {inquiry.part_number || 'N/A'}</p>
                      )}
                      <p style={{ margin: '0.2rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}><strong>Date:</strong> {new Date(inquiry.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>
                </div>

                <div className="inquiry-actions" style={{ minWidth: '160px' }}>
                  <button 
                    type="button"
                    onClick={() => openComposeModal(inquiry, 'quotation')}
                    className="btn btn-primary"
                    style={{ textAlign: 'center', cursor: 'pointer', border: 'none', display: 'block', width: '100%', padding: '0.55rem' }}
                  >
                    Send Quotation
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposeModal(inquiry, 'followup')}
                    className="btn btn-secondary"
                    style={{ textAlign: 'center', cursor: 'pointer', display: 'block', width: '100%', padding: '0.55rem', marginTop: '0.5rem' }}
                  >
                    Follow up mail
                  </button>
                </div>
              </div>
            ))}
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
            width: 860, 
            maxWidth: '94vw', 
            height: '660px', 
            maxHeight: '92vh',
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
                  value={`${selectedInquiry.buyer_name} <${selectedInquiry.buyer_email}>`} 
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

              {composeMode === 'followup' ? (
                <textarea
                  aria-label="Message"
                  value={emailData.body}
                  onChange={e => setEmailData(prev => ({ ...prev, body: e.target.value }))}
                  style={{ flex: 1, minHeight: '260px', border: 'none', outline: 'none', padding: '16px', resize: 'none', fontSize: '14px', fontFamily: 'Arial, sans-serif', lineHeight: 1.5, color: '#202124', background: '#fff' }}
                />
              ) : (
                /* Quotation: opening text, items with a cost column, closing text */
                <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <textarea
                    rows={6}
                    aria-label="Opening text"
                    value={emailData.intro}
                    onChange={e => setEmailData(prev => ({ ...prev, intro: e.target.value }))}
                    style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '8px', resize: 'vertical', fontSize: '14px', fontFamily: 'Arial, sans-serif', lineHeight: 1.5, color: '#202124', background: '#fff' }}
                  />
                  <BulkItemsTable
                    items={selectedInquiry.items}
                    costs={costs}
                    onCost={(id, value) => setCosts(prev => ({ ...prev, [id]: value }))}
                  />
                  <textarea
                    rows={13}
                    aria-label="Delivery details and closing text"
                    value={emailData.closing}
                    onChange={e => setEmailData(prev => ({ ...prev, closing: e.target.value }))}
                    style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '8px', resize: 'vertical', fontSize: '14px', fontFamily: 'Arial, sans-serif', lineHeight: 1.5, color: '#202124', background: '#fff' }}
                  />
                </div>
              )}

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
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={sending}
                  style={{ background: '#0b57d0', border: 'none', borderRadius: '24px', color: '#fff', padding: '10px 24px', fontSize: '14px', fontWeight: '500', cursor: sending ? 'default' : 'pointer', opacity: sending ? 0.7 : 1 }}
                >
                  {sending ? 'Sending…' : composeMode === 'followup' ? 'Send' : 'Send Quotation'}
                </button>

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
