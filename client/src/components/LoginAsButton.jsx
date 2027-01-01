import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';

// Opens an approved buyer's, seller's or reseller's account so the admin can work in it for them
export default function LoginAsButton({ userId, username, role, status, ...props }) {
  const { loginAs } = useAuth();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  if (!['buyer', 'reseller', 'seller', 'provider'].includes(role) || status !== 'approved') return null;

  const open = async (e) => {
    e.stopPropagation();
    setOpening(true);
    try {
      const account = await loginAs(userId);
      navigate(account.role === 'seller' ? '/seller/dashboard' : '/dashboard');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to open account.');
      setOpening(false);
    }
  };
  return (
    <button className="mg-btn mg-btn-primary" disabled={opening} onClick={open} title={`Open @${username}'s account`} {...props}>
      {opening ? 'Opening…' : 'Login as'}
    </button>
  );
}
