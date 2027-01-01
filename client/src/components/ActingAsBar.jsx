import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

// Shown on every page while an admin is working inside a buyer's, seller's or reseller's account
export default function ActingAsBar() {
  const { user, returnToAdmin } = useAuth();
  const navigate = useNavigate();
  if (!user?.actingAdmin) return null;

  const goBack = async () => {
    await returnToAdmin();
    navigate('/admin');
  };

  return (
    <div role="status" style={{
      position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 9000,
      display: 'flex', alignItems: 'center', gap: 12, maxWidth: 'calc(100vw - 24px)',
      padding: '10px 14px', borderRadius: 12, background: '#7c2d12', color: '#fff',
      fontSize: '0.875rem', boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
    }}>
      <span>
        Admin <strong>@{user.actingAdmin.username}</strong> working as {user.role} <strong>@{user.username}</strong>.
        Changes and emails go out in their name.
        {user.role === 'reseller' && ' Enquiries are paid from their wallet.'}
      </span>
      <button onClick={goBack} style={{
        flexShrink: 0, padding: '6px 12px', border: 0, borderRadius: 8,
        background: '#fff', color: '#7c2d12', fontWeight: 700, cursor: 'pointer',
      }}>
        Return to admin
      </button>
    </div>
  );
}
