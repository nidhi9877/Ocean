import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import SuggestInput from '../components/SuggestInput';
import ApplyAllBar from '../components/ApplyAllBar';
import { APPLY_ALL_FIELDS, confirmOverwrite } from '../utils/applyAllFields';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

const API = '/api';

const DEFAULT_ROWS = 5;

// products column → field name used by the rows of this sheet
const ROW_FIELDS = {
  category: 'equipment',
  brand: 'manufacturer',
  model_number: 'modelNumber',
  product_name: 'partName',
  manufactured_at: 'yearOfManufacturer',
  location: 'stockLocation',
  quantity: 'qunatity',
  service_type: 'serviceType',
  payment_mode: 'paymentMode',
  equipment_condition: 'condition',
  warranty: 'warranty',
};
const SHEET_FIELDS = APPLY_ALL_FIELDS.filter(f => ROW_FIELDS[f.key]);

// A row counts as a product once the seller has typed something that identifies it.
// Values that only came from "Apply all" don't count, so untouched rows are never submitted.
const isFilled = (row) => ['equipment', 'manufacturer', 'modelNumber', 'partName', 'partNumer'].some(f => row[f] && !row.applied[f]);

export default function AddBulkData() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [provider, setProvider] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [rows, setRows] = useState([]);
  const [selectedRows, setSelectedRows] = useState([]); // srNo of ticked rows

  useEffect(() => {
    fetchProfile();
  }, []);

  const fetchProfile = async () => {
    try {
      const res = await axios.get(`${API}/seller/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const p = res.data.seller || res.data.provider;
      setProvider(p);
      
      // Initialize rows with provider defaults
      const initialRows = Array.from({ length: DEFAULT_ROWS }, (_, i) => getEmptyRow(i + 1, p));
      setRows(initialRows);
    } catch (err) {
      console.error('Failed to fetch profile:', err);
      setError('Failed to load profile details.');
    } finally {
      setLoading(false);
    }
  };

  const getEmptyRow = (srNo, p) => ({
    srNo,
    equipment: '',
    manufacturer: '',
    modelNumber: '',
    yearOfManufacturer: 'No',
    partName: '',
    partNumer: '',
    stockLocation: '',
    qunatity: '',
    serviceType: '',
    paymentMode: 'pre-payment',
    condition: 'New',
    warranty: '',
    applied: {},
    mail: p ? p.email : user?.email || '',
  });

  const handleRowChange = (index, field, value) => {
    const updated = [...rows];
    updated[index] = { ...updated[index], [field]: value, applied: { ...updated[index].applied, [field]: false } };
    setRows(updated);
  };

  // Fills the ticked rows, or every row when none are ticked
  const isTarget = (row) => selectedRows.length === 0 || selectedRows.includes(row.srNo);
  const applyAll = (field, value) => {
    const rowField = ROW_FIELDS[field.key];
    const targets = rows.filter(isTarget);
    if (!confirmOverwrite(field, value, targets.map(r => r[rowField]))) return;
    setRows(rows.map(r => isTarget(r) ? { ...r, [rowField]: value, applied: { ...r.applied, [rowField]: true } } : r));
    toast.success(`${field.label} set to "${value}" in ${targets.length} row${targets.length === 1 ? '' : 's'}`);
  };
  const toggleRow = (srNo) => setSelectedRows(prev => prev.includes(srNo) ? prev.filter(n => n !== srNo) : [...prev, srNo]);

  const addMoreRows = () => {
    const newRows = Array.from({ length: 3 }, (_, i) => getEmptyRow(rows.length + i + 1, provider));
    setRows([...rows, ...newRows]);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    // Filter out completely empty rows, and skip rows with zero/missing qunatity
    const validRows = [];
    for (const r of rows) {
      const hasAnyData = isFilled(r);
      const qty = Number(r.qunatity);
      if (hasAnyData && qty > 0) {
        if (!r.serviceType) {
          setError(`Please select a Service Type for Row ${r.srNo}.`);
          return;
        }
        validRows.push({
          // Map back to internal model fields for the API
          category: r.equipment,
          brand: r.manufacturer,
          modelNumber: r.modelNumber,
          manufacturedAt: r.yearOfManufacturer,
          productName: r.partName,
          partNumber: r.partNumer,
          location: r.stockLocation,
          quantity: r.qunatity,
          email: r.mail,
          serviceType: r.serviceType,
          payment_mode: r.paymentMode,
          equipmentCondition: r.condition,
          warranty: r.warranty,
          // Default empty fields for old required ones just in case
          companyName: provider ? provider.company_name : '',
          productId: '',
          description: '',
          price: '0',
          additionalInfo: ''
        });
      }
    }
    
    if (validRows.length === 0) {
      setError('Please fill in at least one product with a quantity/stock greater than 0.');
      return;
    }

    setSubmitting(true);
    try {
      await axios.post(
        `${API}/seller/bulk-products`,
        { products: validRows },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setSuccess(`Successfully added ${validRows.length} products!`);
      setTimeout(() => navigate('/seller/dashboard'), 2000);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add products.');
    } finally {
      setSubmitting(false);
    }
  };

  const getExportData = () => {
    return rows.filter(isFilled).map(r => [
      r.equipment || '',
      r.manufacturer || '',
      r.modelNumber || '',
      r.yearOfManufacturer || '',
      r.partName || '',
      r.partNumer || '',
      r.stockLocation || '',
      r.qunatity || 0,
      r.serviceType || 'Supply',
      r.paymentMode || 'pre-payment',
      r.condition || 'New',
      r.warranty || '',
      r.mail || ''
    ]);
  };

  const downloadCSV = () => {
    const data = getExportData();
    if (data.length === 0) return alert('No data to download');
    const headers = ['Equipment', 'Manufacturer', 'Model number', 'Authorization', 'Part Name', 'Part Numer', 'Stock location', 'Qunatity', 'Service Type', 'Payment Mode', 'Condition', 'Warranty', 'Mail'];
    const csvContent = [
      headers.join(','),
      ...data.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'manual_entry_data.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadExcel = () => {
    const data = getExportData();
    if (data.length === 0) return alert('No data to download');
    const headers = ['Equipment', 'Manufacturer', 'Model number', 'Authorization', 'Part Name', 'Part Numer', 'Stock location', 'Qunatity', 'Service Type', 'Payment Mode', 'Condition', 'Warranty', 'Mail'];
    const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Manual Entry");
    XLSX.writeFile(wb, "manual_entry_data.xlsx");
  };

  const downloadPDF = () => {
    const data = getExportData();
    if (data.length === 0) return alert('No data to download');
    const doc = new jsPDF({ orientation: 'landscape' });
    const headers = [['Equipment', 'Manufacturer', 'Model', 'Authorization', 'Part Name', 'Part No.', 'Location', 'Qty', 'Service', 'Payment', 'Condition', 'Warranty', 'Mail']];
    doc.autoTable({
      head: headers,
      body: data,
      theme: 'grid',
      styles: { fontSize: 8 },
      headStyles: { fillColor: [59, 130, 246] }
    });
    doc.save('manual_entry_data.pdf');
  };

  const [showDownloadMenu, setShowDownloadMenu] = useState(false);

  const tdStyle = {
    padding: '0.4rem 0.5rem',
    borderBottom: '1px solid var(--border-color)',
  };

  const inputStyle = {
    width: '100%',
    minWidth: '110px',
    padding: '0.4rem 0.5rem',
    background: 'var(--bg-surface)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-primary)',
    borderRadius: '4px',
    outline: 'none',
    fontSize: '0.85rem',
    transition: 'border-color 0.15s ease',
  };

  // Cell with suggestions from everything already listed on the platform
  const suggestCell = (row, index, rowField, field) => (
    <SuggestInput
      style={inputStyle}
      field={field}
      context={{ category: row.equipment, brand: row.manufacturer, model_number: row.modelNumber, product_name: row.partName }}
      value={row[rowField]}
      onChange={value => handleRowChange(index, rowField, value)}
    />
  );

  return (
    <>
      <Navbar />

      <div className="dashboard-container" style={{ paddingTop: '88px' }}>
        <div className="glass-card" style={{ overflowX: 'auto', padding: '2rem' }}>
          <h2 style={{ marginBottom: '0.5rem', fontFamily: "'Outfit', sans-serif", background: 'var(--accent-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>Excel Data Entry</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.9rem' }}>
            Fill out the details below as you would in an Excel sheet. Products with zero or empty stock/quantity will be skipped.
          </p>

          {error && <div className="alert alert-error">{error}</div>}
          {success && <div className="alert alert-success">{success}</div>}

          {loading ? (
            <div className="spinner" style={{ margin: '2rem auto', width: '40px', height: '40px' }}></div>
          ) : (
            <>
            <div style={{ marginBottom: '1rem' }}>
              <ApplyAllBar
                fields={SHEET_FIELDS}
                targets={[{ key: 'rows', label: selectedRows.length > 0 ? `Apply to ${selectedRows.length} ticked row${selectedRows.length === 1 ? '' : 's'}` : `Apply to all ${rows.length} rows` }]}
                disabled={submitting}
                onApply={applyAll}
              />
              <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', margin: '0.4rem 0 0' }}>
                Choose a column, enter the value once and apply it to every row. Tick rows to fill only those.
              </p>
            </div>
            <form onSubmit={handleSubmit}>
              <div style={{ overflowX: 'auto', marginBottom: '1.5rem' }}>
                <table className="data-table" style={{ minWidth: '1880px' }}>
                  <thead>
                    <tr>
                      <th style={{ ...tdStyle, textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label="Tick all rows"
                          checked={rows.length > 0 && selectedRows.length === rows.length}
                          onChange={e => setSelectedRows(e.target.checked ? rows.map(r => r.srNo) : [])}
                        />
                      </th>
                      <th style={tdStyle}>Sr.</th>
                      <th style={tdStyle}>Equipment</th>
                      <th style={tdStyle}>Manufacturer</th>
                      <th style={tdStyle}>Model number</th>
                      <th style={tdStyle}>Authorization</th>
                      <th style={tdStyle}>Part Name</th>
                      <th style={tdStyle}>Part Numer</th>
                      <th style={tdStyle}>Stock location</th>
                      <th style={tdStyle}>Qunatity *</th>
                      <th style={tdStyle}>Service Type</th>
                      <th style={tdStyle}>Payment Mode</th>
                      <th style={tdStyle}>Condition</th>
                      <th style={tdStyle}>Warranty</th>
                      <th style={tdStyle}>Mail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={index}>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          <input type="checkbox" aria-label={`Tick row ${row.srNo}`} checked={selectedRows.includes(row.srNo)} onChange={() => toggleRow(row.srNo)} />
                        </td>
                        <td style={{ ...tdStyle, color: 'var(--text-muted)', fontSize: '0.8rem', textAlign: 'center' }}>{row.srNo}</td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'equipment', 'category')}
                        </td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'manufacturer', 'brand')}
                        </td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'modelNumber', 'model_number')}
                        </td>
                        <td style={tdStyle}>
                          <select
                            style={inputStyle}
                            value={
                              (() => {
                                const v = row.yearOfManufacturer;
                                if (!v) return 'No';
                                const s = String(v).trim().toLowerCase();
                                return (s === 'yes' || s === 'true' || s === 'y') ? 'Yes' : (s === 'no' || s === 'false' || s === 'n') ? 'No' : v;
                              })()
                            }
                            onChange={e => handleRowChange(index, 'yearOfManufacturer', e.target.value)}
                          >
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                          </select>
                        </td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'partName', 'product_name')}
                        </td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'partNumer', 'part_number')}
                        </td>
                        <td style={tdStyle}>
                          {suggestCell(row, index, 'stockLocation', 'location')}
                        </td>
                        <td style={tdStyle}>
                          <input type="number" style={inputStyle} value={row.qunatity} onChange={e => handleRowChange(index, 'qunatity', e.target.value)} />
                        </td>
                        <td style={tdStyle}>
                          <select style={inputStyle} value={row.serviceType} onChange={e => handleRowChange(index, 'serviceType', e.target.value)}>
                            <option value="">Select Type</option>
                            <option value="Supply">Supply</option>
                            <option value="Supply and Service">Supply and Service</option>
                          </select>
                        </td>
                        <td style={tdStyle}>
                          <select style={inputStyle} value={row.paymentMode} onChange={e => handleRowChange(index, 'paymentMode', e.target.value)}>
                            <option value="pre-payment">pre-payment</option>
                            <option value="credit">credit</option>
                          </select>
                        </td>
                        <td style={tdStyle}>
                          <select style={inputStyle} value={row.condition} onChange={e => handleRowChange(index, 'condition', e.target.value)}>
                            <option value="New">New</option>
                            <option value="Refurbished">Refurbished</option>
                          </select>
                        </td>
                        <td style={tdStyle}>
                          <input style={inputStyle} placeholder="e.g. 2 Years" maxLength={100} value={row.warranty} onChange={e => handleRowChange(index, 'warranty', e.target.value)} />
                        </td>
                        <td style={tdStyle}>
                          <input style={inputStyle} type="email" value={row.mail} onChange={e => handleRowChange(index, 'mail', e.target.value)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              
              <div style={{ display: 'flex', gap: '1rem', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: '1rem' }}>
                  <button type="button" className="btn btn-secondary" onClick={addMoreRows}>
                    + Add More Rows
                  </button>
                  <div style={{ position: 'relative' }}>
                    <button 
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowDownloadMenu(!showDownloadMenu)}
                    >
                      Download Data
                    </button>
                    {showDownloadMenu && (
                      <div style={{
                        position: 'absolute',
                        bottom: '100%',
                        left: 0,
                        marginBottom: '0.5rem',
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-color)',
                        borderRadius: 'var(--radius-sm)',
                        boxShadow: '0 -4px 12px rgba(0,0,0,0.1)',
                        display: 'flex',
                        flexDirection: 'column',
                        zIndex: 10,
                        overflow: 'hidden',
                        minWidth: '180px'
                      }}>
                        <button type="button" onClick={() => { downloadCSV(); setShowDownloadMenu(false); }} style={{ padding: '0.75rem 1rem', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border-color)', textAlign: 'left', cursor: 'pointer', color: 'var(--text-primary)' }}>Download CSV</button>
                        <button type="button" onClick={() => { downloadExcel(); setShowDownloadMenu(false); }} style={{ padding: '0.75rem 1rem', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border-color)', textAlign: 'left', cursor: 'pointer', color: 'var(--text-primary)' }}>Download Excel</button>
                        <button type="button" onClick={() => { downloadPDF(); setShowDownloadMenu(false); }} style={{ padding: '0.75rem 1rem', background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer', color: 'var(--text-primary)' }}>Download PDF</button>
                      </div>
                    )}
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Submitting...' : 'Submit Data'}
                </button>
              </div>
            </form>
            </>
          )}
        </div>
      </div>
    </>
  );
}
