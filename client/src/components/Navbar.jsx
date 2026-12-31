import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Navbar() {
  const { user, logout, returnToAdmin } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    if (user?.actingAdmin) {
      await returnToAdmin();
      navigate('/admin');
      return;
    }
    logout();
    navigate('/');
  };

  return (
    <nav className="navbar">
      <Link to={!user ? '/' : user?.role === 'seller' || user?.role === 'provider' ? '/seller/dashboard' : user?.role === 'management' ? '/management/dashboard' : user?.role === 'admin' ? '/admin' : '/dashboard'} className="navbar-brand">
        <img
          src="/transparent_logo.png"
          alt="MarineStockHub"
          style={{ height: '42px', width: 'auto', objectFit: 'contain', display: 'block' }}
        />
      </Link>

      <div className="navbar-links">
        {user && (
          <span className="nav-user">
            <span>{user.username}</span>
            <span className={`nav-user-badge ${user.role === 'seller' || user.role === 'provider' ? 'badge-seller' : user.role === 'management' ? 'badge-management' : user.role === 'reseller' ? 'badge-reseller' : 'badge-buyer'}`}>
              {user.role === 'provider' ? 'seller' : user.role}
            </span>
          </span>
        )}
        {user ? (
          <button className="btn btn-sm btn-secondary" onClick={handleLogout}>
            Logout
          </button>
        ) : (
          <>
            <Link to="/login" className="btn btn-sm btn-secondary">Log in</Link>
            <Link to="/buyer/register" className="btn btn-sm btn-primary">Register</Link>
          </>
        )}
      </div>
    </nav>
  );
}
