import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import UploadModal from '../components/UploadModal';

const API = '/api';

export default function AddDataOptions() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();
  const [showInitialWarning, setShowInitialWarning] = useState(Boolean(location.state?.firstTimeUploadWarning));
  const [showUploadModal, setShowUploadModal] = useState(false);
  const uploadedSuccessfullyRef = useRef(false);

  useEffect(() => {
    if (!token) return;
    axios.get(`${API}/seller/stock-status`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        setShowInitialWarning(Boolean(res.data?.needsInitialUpload));
      })
      .catch(() => {});
  }, [token]);

  return (
    <>
      <Navbar />

      <div className="page-container page-with-nav" style={{ alignItems: 'center' }}>
        <div className="content-container-xl" style={{ maxWidth: '920px' }}>
          {showInitialWarning && (
            <div
              role="alert"
              style={{
                marginBottom: '1.5rem',
                padding: '1rem 1.25rem',
                borderRadius: 'var(--radius-md)',
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                color: '#92400e',
                fontWeight: 600,
                fontSize: '0.95rem',
                textAlign: 'center',
              }}
            >
              Welcome! You haven&apos;t uploaded your stock yet. Please upload your stock to continue.
            </div>
          )}

          <div className="glass-card" style={{ padding: '3rem', textAlign: 'center', animation: 'fadeIn 0.6s ease-out' }}>
            <h2 style={{ fontFamily: "'Outfit', sans-serif", fontSize: '2rem', marginBottom: '0.75rem', background: 'var(--accent-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              How would you like to add products?
            </h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '2.5rem', fontSize: '1.05rem' }}>
              Choose a method to upload your spare products inventory.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1.5rem' }}>
              
              {/* Excel / CSV Master Upload Option */}
              <div 
                className="glass-card" 
                style={{ padding: '2rem 1.5rem', cursor: 'pointer', background: 'var(--bg-surface)', border: '1px solid var(--border-color)' }}
                onClick={() => setShowUploadModal(true)}
              >
                <h3 style={{ fontSize: '1.25rem', color: 'var(--text-primary)', marginBottom: '0.75rem', fontFamily: "'Outfit', sans-serif" }}>Upload Excel / CSV</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: '1.6' }}>
                  Upload .xlsx, .xls, or .csv spreadsheets directly with department grouping.
                </p>
                <button type="button" className="btn btn-primary" style={{ marginTop: '1.5rem', width: '100%' }}>Upload Excel / CSV</button>
              </div>

              {/* CSV Upload Option */}
              <div 
                className="glass-card" 
                style={{ padding: '2rem 1.5rem', cursor: 'pointer', background: 'var(--bg-surface)', border: '1px solid var(--border-color)' }}
                onClick={() => navigate('/seller/add-csv')}
              >
                <h3 style={{ fontSize: '1.25rem', color: 'var(--text-primary)', marginBottom: '0.75rem', fontFamily: "'Outfit', sans-serif" }}>Upload CSV File</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: '1.6' }}>
                  Fastest way for bulk uploads. Upload your existing inventory spreadsheet directly.
                </p>
                <button type="button" className="btn btn-secondary" style={{ marginTop: '1.5rem', width: '100%' }}>Select &amp; Upload File</button>
              </div>

              {/* Manual Entry Option */}
              <div 
                className="glass-card" 
                style={{ padding: '2rem 1.5rem', cursor: 'pointer', background: 'var(--bg-surface)', border: '1px solid var(--border-color)' }}
                onClick={() => navigate('/seller/add-data')}
              >
                <h3 style={{ fontSize: '1.25rem', color: 'var(--text-primary)', marginBottom: '0.75rem', fontFamily: "'Outfit', sans-serif" }}>Add Manually</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: '1.6' }}>
                  Use our built-in spreadsheet-like interface to enter your products one by one.
                </p>
                <button type="button" className="btn btn-secondary" style={{ marginTop: '1.5rem', width: '100%' }}>Enter Manually</button>
              </div>

            </div>
          </div>
        </div>
      </div>

      {showUploadModal && (
        <UploadModal
          onClose={() => {
            setShowUploadModal(false);
            if (uploadedSuccessfullyRef.current || !showInitialWarning) {
              navigate('/seller/dashboard');
            }
          }}
          onSuccess={() => {
            uploadedSuccessfullyRef.current = true;
            setShowInitialWarning(false);
          }}
        />
      )}
    </>
  );
}
