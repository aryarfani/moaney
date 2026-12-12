import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, type Txn } from '../api';
import { SearchSelect, TxnRow, TxnSheet } from '../components';
import { AddPanel, today } from './Add';
import { useStore } from '../store';
import './desk-main.css';

const PAGE = 100;

const SORTS: [string, string][] = [
  ['date_desc', 'Newest first'], ['date_asc', 'Oldest first'], ['amount_desc', 'Amount: high to low'], ['amount_asc', 'Amount: low to high'],
  ['description_asc', 'Description: A to Z'], ['description_desc', 'Description: Z to A'],
];
const GROUP_KEY = 'moaney.history.group';
const readGroup = () => { try { return localStorage.getItem(GROUP_KEY) !== '0'; } catch { return true; } };

function dayLabel(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function HistoryPage() {
  const { wallets, categories, money } = useStore();
  const [rows, setRows] = useState<Txn[]>([]);
  const [more, setMore] = useState(false);
  const [q, setQ] = useState('');
  const [walletId, setWalletId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [type, setType] = useState('');
  const [group, setGroupState] = useState(readGroup);
  const [sort, setSort] = useState('date_desc');
  const [open, setOpen] = useState<Txn | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const nav = useNavigate();
  const adding = useLocation().pathname === '/add'; // /add is this page with the panel open, so filters and scroll survive
  const [addDate, setAddDate] = useState(today);

  // Sorting by anything but date can't be grouped by day, so grouped always means newest first.
  const query = useMemo(() => ({ q, wallet: walletId, category: categoryId, type, sort: group ? 'date_desc' : sort }), [q, walletId, categoryId, type, group, sort]);
  const setGroup = (on: boolean) => {
    setGroupState(on);
    if (on) setSort('date_desc');
    try { localStorage.setItem(GROUP_KEY, on ? '1' : '0'); } catch { /* per-viewer convenience only */ }
  };
  const sortBy = (key: 'amount' | 'description') => {
    const first = key === 'amount' ? 'desc' : 'asc';
    setSort(sort.startsWith(key) ? `${key}_${sort.endsWith('desc') ? 'asc' : 'desc'}` : `${key}_${first}`);
    setGroup(false);
  };
  const arrow = (key: string) => (!group && sort.startsWith(key) ? (sort.endsWith('desc') ? ' ▼' : ' ▲') : '');

  const load = useCallback(async (offset: number, replace: boolean) => {
    try {
      const data = await api.transactions({ ...query, limit: PAGE, offset });
      setRows((prev) => (replace ? data : [...prev, ...data]));
      setMore(data.length === PAGE);
      setError('');
    } catch {
      setError('Could not load history.');
    }
  }, [query]);

  useEffect(() => {
    const t = setTimeout(() => void load(0, true), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const days = useMemo(() => {
    const out: { date: string; items: Txn[]; spent: number }[] = [];
    for (const t of rows) {
      let g = out[out.length - 1];
      if (!g || g.date !== t.localDate) {
        g = { date: t.localDate, items: [], spent: 0 };
        out.push(g);
      }
      g.items.push(t);
      if (t.type === 'expense') g.spent += t.amount;
    }
    return out;
  }, [rows]);

  // While adding, a day with no entries gets an empty slot in the list so the gap is visible.
  const shown = useMemo(() => {
    if (!adding || days.some((d) => d.date === addDate)) return days;
    const at = days.findIndex((d) => d.date < addDate);
    if (at < 0 && more) return days; // older than what is loaded
    const empty = { date: addDate, items: [] as Txn[], spent: 0 };
    return at < 0 ? [...days, empty] : [...days.slice(0, at), empty, ...days.slice(at)];
  }, [days, adding, addDate, more]);

  const active = [walletId, categoryId, type].filter(Boolean).length;
  const clearFilters = () => { setWalletId(''); setCategoryId(''); setType(''); };
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
      e.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, []);
  useEffect(() => { if (!adding) setAddDate(today()); }, [adding]); // each opening starts on today
  // The day being added to, scrolled into view so past entries can be checked while typing.
  const scrolled = useRef(false);
  useEffect(() => {
    const first = !scrolled.current;
    scrolled.current = adding;
    if (!adding || (first && addDate === today())) return; // opening on today leaves the scroll position alone
    document.getElementById(`day-${addDate}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [adding, addDate, days.length]);
  // The page needs room under the list equal to the sheet's height, which changes with the tab and the review list.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.add-dock');
    if (!adding || !el) return;
    const fit = () => document.documentElement.style.setProperty('--dock-h', `${el.offsetHeight}px`);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--dock-h'); };
  }, [adding]);
  // A phone keyboard covers fixed elements; lift the sheet by the covered height.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!adding || !vv) return;
    const fit = () => {
      const covered = window.innerHeight - vv.height - vv.offsetTop;
      document.documentElement.style.setProperty('--kb', `${covered > 80 ? Math.round(covered) : 0}px`);
    };
    fit();
    vv.addEventListener('resize', fit);
    return () => { vv.removeEventListener('resize', fit); document.documentElement.style.removeProperty('--kb'); };
  }, [adding]);
  const openRow = (x: Txn) => { setEditing(false); setOpen(x); };
  const editRow = (x: Txn) => { setEditing(true); setOpen(x); };

  return (
    <>
      <div className="hist-bar">
        <h1>History<span className="muted hist-count">{rows.length}{more ? '+' : ''} {rows.length === 1 ? 'entry' : 'entries'}</span></h1>
        <label className="hist-search">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input ref={search} type="search" placeholder="Search description" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <button className={`btn ghost${filtersOpen ? ' on' : ''}`} aria-expanded={filtersOpen} aria-controls="hist-filters" onClick={() => setFiltersOpen((o) => !o)}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16l-6 8v6l-4-2v-4z" /></svg>
          Filters{active > 0 && <span className="hist-badge" aria-label={`${active} active`}>{active}</span>}
        </button>
        <button className="btn hist-add" onClick={() => nav(adding ? '/history' : '/add')} aria-pressed={adding}>+ Add</button>
      </div>
      <div id="hist-filters" className={`hist-fpanel${filtersOpen ? ' open' : ''}`}>
        <div>
          <div className="hist-filters">
            <div className="row">
              <SearchSelect ariaLabel="Wallet" allLabel="All wallets" value={walletId} onChange={setWalletId} options={wallets.map((w) => ({ value: String(w.id), label: w.name, emoji: w.emoji }))} />
              <SearchSelect ariaLabel="Category" allLabel="All categories" value={categoryId} onChange={setCategoryId} options={categories.filter((c) => !c.archived || String(c.id) === categoryId).map((c) => ({ value: String(c.id), label: c.name, emoji: c.emoji }))} />
            </div>
            <div className="seg" role="group" aria-label="Type">
              {[['', 'All'], ['expense', 'Out'], ['income', 'In'], ['transfer', 'Moves']].map(([v, label]) => (
                <button key={v} aria-pressed={type === v} onClick={() => setType(v!)}>{label}</button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Layout">
              <button aria-pressed={group} onClick={() => setGroup(true)}>By date</button>
              <button aria-pressed={!group} onClick={() => setGroup(false)}>Flat list</button>
            </div>
            {!group && (
              <select className="input hist-sort" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
                {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            )}
            {active > 0 && <button className="hist-clear" onClick={clearFilters}>Clear</button>}
          </div>
        </div>
      </div>
      {error && <div className="notice" role="alert">{error}</div>}
      {days.length === 0 && !error && <div className="card muted" style={{ textAlign: 'center' }}>No entries match.</div>}
      {days.length > 0 && (
        <div className="card flush txn-table hist-tbl">
          <div className="txn-head with-act" aria-hidden={group || undefined}>
            <span />
            {group ? <span>Description</span> : <button className="th" onClick={() => sortBy('description')}>Description{arrow('description')}</button>}
            <span>Category</span><span>Wallet</span><span>Source</span>
            {group ? <span>Amount</span> : <button className="th" onClick={() => sortBy('amount')}>Amount{arrow('amount')}</button>}
            <span />
          </div>
          {group ? shown.map((d) => (
            <section key={d.date} id={`day-${d.date}`} className={adding && d.date === addDate ? 'day-hl' : undefined} aria-label={dayLabel(d.date)}>
              <div className="day"><span>{dayLabel(d.date)}</span><span className="num">{d.spent ? money(d.spent) : ''}</span></div>
              {d.items.length === 0 && <div className="item day-empty">Nothing logged on this day yet</div>}
              {d.items.map((t) => <TxnRow key={t.id} t={t} onOpen={openRow} onEdit={editRow} />)}
            </section>
          )) : rows.map((t) => <TxnRow key={t.id} t={t} showDate onOpen={openRow} onEdit={editRow} />)}
        </div>
      )}
      {more && <button className="btn ghost" onClick={() => void load(rows.length, false)}>Load more</button>}
      {adding && (
        <aside className="add-dock" aria-label="Add entries">
          <AddPanel date={addDate} onDate={setAddDate} onSaved={() => void load(0, true)} onClose={() => nav('/history')} />
        </aside>
      )}
      {open && <TxnSheet key={`${open.id}${editing}`} txn={open} startEditing={editing} onClose={() => setOpen(null)} onChanged={() => void load(0, true)} />}
    </>
  );
}
