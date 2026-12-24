import { useEffect } from 'react';
import { Link } from 'react-router-dom';

// Shown when a visitor who isn't signed in tries to send an enquiry (products) or request stock (request)
export default function EnquiryGateModal({ products = [], request, saved, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const names = products.slice(0, 3).map(p => p.product_name || p.category || 'Product').join(', ');

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', animation: 'fadeIn 0.2s' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="enquiry-gate-title"
        style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', boxShadow: '0 25px 60px rgba(0,0,0,0.35)', width: 460, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.75rem', border: '1px solid var(--border-color)', animation: 'scaleIn 0.25s' }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
          <h3 id="enquiry-gate-title" style={{ fontFamily: "'Outfit',sans-serif", fontSize: '1.35rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Log in or register to {request ? 'request this stock' : 'send your enquiry'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-muted)' }}>✕</button>
        </div>

        <div style={{ margin: '1rem 0', padding: '0.75rem 1rem', background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', fontSize: '0.88rem' }}>
          {request ? (
            <><strong>Stock needed:</strong>{' '}<span style={{ color: 'var(--text-secondary)' }}>{request.item}</span></>
          ) : (
            <>
              <strong>{products.length} product{products.length === 1 ? '' : 's'} selected:</strong>{' '}
              <span style={{ color: 'var(--text-secondary)' }}>{names}{products.length > 3 && ` + ${products.length - 3} more`}</span>
            </>
          )}
        </div>

        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.6, margin: '0 0 1.25rem' }}>
          {saved && `We will keep your ${request ? 'request' : 'selection'} on this device, ready to send once you log in. `}
          New accounts are reviewed by our team, and we email you when yours is approved.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <Link to="/login" className="btn btn-primary btn-block" autoFocus>Log in</Link>
          <Link to="/buyer/register" className="btn btn-secondary btn-block">Register as a buyer</Link>
          <Link to="/reseller/register" className="btn btn-secondary btn-block">Register as a reseller</Link>
          <Link to="/seller/register" className="btn btn-secondary btn-block">Register as a seller</Link>
          <button type="button" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.4rem', fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-muted)' }}>
            Keep browsing
          </button>
        </div>
      </div>
    </div>
  );
}
