import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import InstallPrompt from '../components/InstallPrompt';

// The landing page is the client's interactive brochure (public/brochure.html).
// It is framed rather than ported into React because it ships its own Tailwind
// (CDN) build, which would otherwise restyle the whole app.
export default function WelcomePage() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="page-container">
        <div className="spinner" style={{ width: '40px', height: '40px' }}></div>
      </div>
    );
  }

  // If already logged in, redirect to dashboard
  if (user) {
    return <Navigate to={user.role === 'seller' || user.role === 'provider' ? '/seller/dashboard' : '/dashboard'} replace />;
  }

  return (
    <>
      <iframe
        src="/brochure.html"
        title="MarineStockHub"
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          border: 'none',
          zIndex: 10,
          background: '#fff',
        }}
      />
      <div style={{ position: 'fixed', left: '50%', bottom: '1rem', transform: 'translateX(-50%)', zIndex: 20 }}>
        <InstallPrompt />
      </div>
    </>
  );
}
