import { createContext, useContext, useState, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';

const AuthContext = createContext(null);

function decodeJwtPayload(jwtToken) {
  try {
    const parts = jwtToken.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function isTokenExpired(jwtToken) {
  if (!jwtToken) return true;
  const payload = decodeJwtPayload(jwtToken);
  if (!payload || !payload.exp) return true;
  return Date.now() >= payload.exp * 1000;
}

// While an admin works in a buyer's or seller's account, the admin's own login waits under these keys
const ADMIN_TOKEN = 'marine_admin_token';
const ADMIN_USER = 'marine_admin_user';

function clearSavedLogin() {
  ['marine_token', 'marine_user', ADMIN_TOKEN, ADMIN_USER].forEach(key => localStorage.removeItem(key));
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Load saved auth from localStorage
    const savedToken = localStorage.getItem('marine_token');
    const savedUser = localStorage.getItem('marine_user');

    if (savedToken && savedUser) {
      if (isTokenExpired(savedToken)) {
        clearSavedLogin();
        setToken(null);
        setUser(null);
      } else {
        setToken(savedToken);
        try {
          setUser(JSON.parse(savedUser));
        } catch {
          setUser(null);
          localStorage.removeItem('marine_user');
        }
      }
    }
    setLoading(false);
  }, []);

  // Global response interceptor to handle expired/invalid tokens
  useEffect(() => {
    const interceptor = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        const errorMsg = error.response?.data?.error;
        const status = error.response?.status;

        if (
          status === 401 ||
          (status === 403 && (errorMsg === 'Invalid or expired token' || errorMsg?.includes('Session expired')))
        ) {
          if (localStorage.getItem('marine_token')) {
            clearSavedLogin();
            setUser(null);
            setToken(null);
            toast.error('Your session has expired. Please log in again.');
          }
        }
        return Promise.reject(error);
      }
    );

    return () => {
      axios.interceptors.response.eject(interceptor);
    };
  }, []);

  // Sync auth state across browser tabs in real-time
  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === 'marine_token') {
        if (!e.newValue) {
          setUser(null);
          setToken(null);
        } else {
          setToken(e.newValue);
          const savedUser = localStorage.getItem('marine_user');
          try {
            setUser(savedUser ? JSON.parse(savedUser) : null);
          } catch {
            setUser(null);
          }
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Periodic heartbeat to keep session active while browser tab is open
  useEffect(() => {
    if (!token) return;

    const sendHeartbeat = async () => {
      try {
        await axios.post('/api/auth/heartbeat', {}, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch (err) {
        if (err.response?.status === 401) {
          clearSavedLogin();
          setUser(null);
          setToken(null);
          toast.error('Session expired or logged out.');
        }
      }
    };

    const interval = setInterval(sendHeartbeat, 25000);
    return () => clearInterval(interval);
  }, [token]);

  const login = (userData, authToken) => {
    setUser(userData);
    setToken(authToken);
    localStorage.setItem('marine_token', authToken);
    localStorage.setItem('marine_user', JSON.stringify(userData));
  };

  // Admin only: switch this browser into a buyer's or seller's account
  const loginAs = async (userId) => {
    const { data } = await axios.post(`/api/admin/users/${userId}/login-as`, {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    localStorage.setItem(ADMIN_TOKEN, token);
    localStorage.setItem(ADMIN_USER, JSON.stringify(user));
    login(data.user, data.token);
    return data.user;
  };

  // Leave the opened account and restore the admin's own login
  const returnToAdmin = async () => {
    const adminToken = localStorage.getItem(ADMIN_TOKEN);
    const adminUser = localStorage.getItem(ADMIN_USER);
    if (!adminToken || !adminUser) return logout();
    try {
      await axios.post('/api/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } });
    } catch (err) {
      console.error('Logout error:', err);
    }
    localStorage.removeItem(ADMIN_TOKEN);
    localStorage.removeItem(ADMIN_USER);
    toast.dismiss();
    login(JSON.parse(adminUser), adminToken);
  };

  const logout = async () => {
    if (token) {
      try {
        await axios.post('/api/auth/logout', {}, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch (err) {
        console.error('Logout error:', err);
      }
    }
    setUser(null);
    setToken(null);
    clearSavedLogin();
    toast.dismiss(); // Clear all notifications on logout
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, loginAs, returnToAdmin }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
