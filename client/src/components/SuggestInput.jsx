import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';

const API = '/api';
const DEBOUNCE_MS = 120;
const LIST_MAX_HEIGHT = 280;

function Highlighted({ text, query }) {
  const q = query.trim().toLowerCase();
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return text;
  return <>{text.slice(0, at)}<span className="search-highlight">{text.slice(at, at + q.length)}</span>{text.slice(at + q.length)}</>;
}

// Text input that suggests values already used on the platform while the seller types.
// field:   products column to suggest for (category, brand, model_number, …)
// context: other cells of the same row, so related values are offered first
// Free text is always allowed. The list is rendered in <body> so scrolling tables can't clip it.
export default function SuggestInput({ field, context, value, onChange, ...inputProps }) {
  const { token } = useAuth();
  const listId = useId();
  const inputRef = useRef(null);
  const timerRef = useRef(null);
  const requestRef = useRef(null);
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState(null);
  const open = items.length > 0;

  const close = () => {
    clearTimeout(timerRef.current);
    requestRef.current?.abort();
    setItems([]);
    setActive(-1);
  };

  useEffect(() => () => { clearTimeout(timerRef.current); requestRef.current?.abort(); }, []);

  const lookUp = (text, delay) => {
    clearTimeout(timerRef.current);
    requestRef.current?.abort();
    timerRef.current = setTimeout(async () => {
      const request = new AbortController();
      requestRef.current = request;
      try {
        const res = await axios.get(`${API}/seller/suggestions`, {
          params: { ...context, field, q: text },
          headers: { Authorization: `Bearer ${token}` },
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        const list = res.data.suggestions || [];
        setItems(list.length === 1 && list[0] === text.trim() ? [] : list);
        setActive(-1);
      } catch {
        // Suggestions are optional: typing carries on without them
        if (!request.signal.aborted) close();
      }
    }, delay);
  };

  const choose = (text) => {
    onChange(text);
    close();
  };

  const handleKeyDown = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); lookUp(value || '', 0); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i <= 0 ? items.length : i) - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(items[active]); }
    else if (e.key === 'Tab' && active >= 0) choose(items[active]); // and move on to the next cell
  };

  // Keep the list attached to the input while the table or page scrolls
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = inputRef.current.getBoundingClientRect();
      const below = window.innerHeight - r.bottom;
      const above = below < LIST_MAX_HEIGHT && r.top > below;
      const width = Math.min(Math.max(r.width, 240), window.innerWidth - 16);
      setPos({
        left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
        width,
        maxHeight: Math.min(LIST_MAX_HEIGHT, (above ? r.top : below) - 12),
        ...(above ? { bottom: window.innerHeight - r.top + 2 } : { top: r.bottom + 2 }),
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return (
    <>
      <input
        {...inputProps}
        ref={inputRef}
        value={value ?? ''}
        onChange={e => { onChange(e.target.value); lookUp(e.target.value, DEBOUNCE_MS); }}
        onFocus={() => { if (!value) lookUp('', 0); }}
        onBlur={close}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
      />
      {open && pos && createPortal(
        <div id={listId} role="listbox" className="suggest-input-list" style={pos} onMouseDown={e => e.preventDefault()}>
          {items.map((text, i) => (
            <div
              key={text}
              id={`${listId}-${i}`}
              ref={el => { if (el && i === active) el.scrollIntoView({ block: 'nearest' }); }}
              role="option"
              aria-selected={i === active}
              title={text}
              className={`suggest-input-option ${i === active ? 'active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(text)}
            >
              <Highlighted text={text} query={value || ''} />
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
