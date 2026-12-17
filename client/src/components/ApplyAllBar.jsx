import { useState } from 'react';
import SuggestInput from './SuggestInput';

// "Apply all": pick a column, enter a value once, and fill it into many rows.
// fields:  entries of APPLY_ALL_FIELDS the sheet has
// targets: [{ key, label }] — one button per group of rows; empty shows `hint` instead
// onApply: (field, value, targetKey)
export default function ApplyAllBar({ fields, targets, hint, disabled, onApply }) {
  const [fieldKey, setFieldKey] = useState(fields[0].key);
  const [value, setValue] = useState('');
  const field = fields.find(f => f.key === fieldKey);
  const text = String(value).trim();
  const valid = field.type === 'number' ? /^[1-9]\d{0,8}$/.test(text) : Boolean(text);

  const chooseField = (key) => {
    setFieldKey(key);
    setValue(fields.find(f => f.key === key).options?.[0] || '');
  };

  const apply = (targetKey) => { if (valid && !disabled) onApply(field, text, targetKey); };

  const inputProps = {
    className: 'apply-all-input',
    'aria-label': `${field.label} value`,
    placeholder: field.placeholder || `Enter ${field.label}`,
    maxLength: field.maxLength,
  };

  return (
    <form className="apply-all-bar" onSubmit={e => { e.preventDefault(); if (targets.length) apply(targets[0].key); }}>
      <span className="apply-all-title">Apply all</span>
      <select className="apply-all-input" aria-label="Column to fill" value={fieldKey} onChange={e => chooseField(e.target.value)}>
        {fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
      </select>
      {field.options ? (
        <select className="apply-all-input" aria-label={`${field.label} value`} value={value} onChange={e => setValue(e.target.value)}>
          {field.options.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : field.suggest ? (
        <SuggestInput key={field.key} {...inputProps} field={field.key} value={value} onChange={setValue} />
      ) : (
        <input key={field.key} {...inputProps} type={field.type || 'text'} min={field.type === 'number' ? 1 : undefined} value={value} onChange={e => setValue(e.target.value)} />
      )}
      {targets.length === 0
        ? <span className="apply-all-hint">{hint}</span>
        : targets.map((t, i) => (
          <button key={t.key} type={i === 0 ? 'submit' : 'button'} className="apply-all-btn" disabled={disabled || !valid}
            onClick={i === 0 ? undefined : () => apply(t.key)}>
            {t.label}
          </button>
        ))}
    </form>
  );
}
