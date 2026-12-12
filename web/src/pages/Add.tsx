import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type Proposal, type Txn } from '../api';
import { TxnForm, toMinor } from '../components';
import { useStore } from '../store';
import './desk-main.css';

export const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const bad = (p: Proposal) => p.amount === null || p.problems.length > 0 || !p.walletId || (p.type === 'transfer' ? !p.toWalletId : !p.categoryId);

type EntryKey = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'repeat' | 'isComposing'>;
const isEntryEnter = (e: EntryKey) => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing;

export function typedEntryAction(e: EntryKey, text: string, proposals: Proposal[], busy: boolean): 'read' | 'save' | null {
  if (!isEntryEnter(e) || e.repeat || busy || !text.trim()) return null;
  if (proposals.length === 0) return 'read';
  return proposals.some(bad) ? null : 'save';
}

export interface Past { text: string; amount: number; count: number }

/** Distinct past descriptions with how often they were used and the latest amount (txns arrive newest first). */
export function pastEntries(txns: Pick<Txn, 'description' | 'amount' | 'type'>[]): Past[] {
  const by = new Map<string, Past>();
  for (const t of txns) {
    const text = t.description.trim();
    if (!text || t.type === 'transfer') continue;
    const k = text.toLowerCase();
    const p = by.get(k);
    if (p) p.count++; else by.set(k, { text, amount: t.amount, count: 1 });
  }
  return [...by.values()];
}

// The part still being typed: after the last newline, comma or " dan "/" and ".
export const currentSegment = (text: string) => text.split(/\n|,|\s(?:dan|and)\s/i).pop() ?? '';

/** Past entries matching a description still being typed (no amount yet), prefix matches first. */
export function completions(past: Past[], segment: string, limit = 6): Past[] {
  const q = segment.trim().toLowerCase();
  if (q.length < 2 || /\d/.test(q)) return [];
  const rank = (p: Past) => {
    const t = p.text.toLowerCase();
    return t.startsWith(q) ? 0 : t.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2;
  };
  return past.filter((p) => p.text.toLowerCase() !== q && rank(p) < 2)
    .sort((a, b) => rank(a) - rank(b) || b.count - a.count).slice(0, limit);
}

/** Amount as people type it: 18000 → "18k", 2500000 → "2.5jt" is avoided; only whole k/jt are shortened. */
export function plainAmount(minor: number): string {
  const u = Math.round(minor / 100);
  if (u >= 1_000_000 && u % 1_000_000 === 0) return `${u / 1_000_000}jt`;
  if (u >= 1000 && u % 1000 === 0) return `${u / 1000}k`;
  return String(u);
}

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The Add panel docked on History: the date is owned by the page so the list can follow it. */
export function AddPanel({ date, onDate, onSaved, onClose }: { date: string; onDate: (d: string) => void; onSaved: () => void; onClose: () => void }) {
  const { wallets, categories, money, wallet, category, reload } = useStore();
  const [mode, setMode] = useState<'type' | 'form'>('type');
  const [text, setText] = useState('');
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [past, setPast] = useState<Past[]>([]);
  const [hi, setHi] = useState(0);
  const [closed, setClosed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  const loadPast = () => api.transactions({ limit: 500 }).then((t) => setPast(pastEntries(t))).catch(() => {});
  useEffect(() => { void loadPast(); }, []);
  // On a phone, focusing at once would raise the keyboard over the list the sheet is meant to show.
  useEffect(() => { if (window.matchMedia('(min-width: 1024px)').matches) box.current?.focus(); }, []);

  const seg = currentSegment(text); // shortcut: completes at the end of the text only, not mid-text at the caret
  const options = closed ? [] : completions(past, seg);
  const pick = (p: Past) => {
    const start = text.length - seg.length;
    const lead = /^\s*/.exec(seg)![0];
    const next = `${text.slice(0, start)}${lead}${p.text} ${plainAmount(p.amount)}`;
    setText(next);
    setProposals([]);
    setHi(0);
    box.current?.focus();
  };

  const real = wallets.filter((w) => w.kind !== 'history' && !w.archived);
  const defaultWallet = (real.find((w) => w.kind === 'cash') ?? real[0])?.id ?? 0;

  async function parse() {
    setBusy(true);
    setError('');
    try {
      setProposals(await api.parse(text));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not read that');
    }
    setBusy(false);
  }

  async function save(items: Proposal[]) {
    setBusy(true);
    setError('');
    try {
      await api.createBulk(items.map((p) => ({
        type: p.type, amount: p.amount, walletId: p.walletId, toWalletId: p.type === 'transfer' ? p.toWalletId : null,
        categoryId: p.type === 'transfer' ? null : p.categoryId, description: p.description, source: 'typed',
        occurredAt: date === today() ? undefined : date,
      })));
      await reload();
      void loadPast();
      setSaved(`Saved ${items.length} ${items.length === 1 ? 'entry' : 'entries'}${date === today() ? '' : ` for ${shortDay(date)}`}`);
      setText('');
      setProposals([]);
      setBusy(false);
      onSaved();
      box.current?.focus();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save');
      setBusy(false);
    }
  }

  const patch = (i: number, p: Partial<Proposal>) => setProposals((all) => all.map((x, j) => (j === i ? { ...x, ...p, problems: [] } : x)));

  return (
    <>
      <div className="dock-head">
        <h2>Add</h2>
        <div className="seg" role="group" aria-label="Entry mode">
          <button aria-pressed={mode === 'type'} onClick={() => setMode('type')}>Type it</button>
          <button aria-pressed={mode === 'form'} onClick={() => setMode('form')}>Form</button>
        </div>
        <button type="button" className="dock-x" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="dock-dates" role="group" aria-label="Date">
        <button type="button" className="chip" aria-pressed={date === today()} onClick={() => onDate(today())}>Today</button>
        <button type="button" className="chip" aria-pressed={date === dayBefore(today())} onClick={() => onDate(dayBefore(today()))}>Yesterday</button>
        <input id="free-date" className="input" type="date" aria-label="Pick a date" max={today()} value={date} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* older browsers: the field's own icon still opens it */ } }} onChange={(e) => onDate(e.target.value || today())} />
      </div>
      {error && <div className="err" role="alert">{error}</div>}
      {saved && <div className="ok" role="status">{saved}</div>}

      {mode === 'type' ? (
        <div className="add-grid">
          <div className="add-main">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label htmlFor="free" className="muted small" style={{ fontWeight: 700 }}>Type one or more payments</label>
            <div style={{ position: 'relative' }}>
            <textarea id="free" ref={box} className="input" style={{ width: '100%' }} value={text} autoComplete="off" role="combobox" aria-expanded={options.length > 0} aria-controls="free-opts"
              onChange={(e) => { setText(e.target.value); setProposals([]); setSaved(''); setHi(0); setClosed(false); }}
              onClick={() => setHi(0)}
              aria-describedby="entry-keyboard-hint"
              onKeyDown={(e) => {
                if (options.length > 0 && !e.nativeEvent.isComposing) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length); return; }
                  if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(options[Math.min(hi, options.length - 1)]!); return; }
                  if (e.key === 'Escape') { setClosed(true); return; }
                }
                if (isEntryEnter(e.nativeEvent)) e.preventDefault();
                const action = typedEntryAction(e.nativeEvent, text, proposals, busy);
                if (action === 'read') void parse();
                if (action === 'save') void save(proposals);
              }}
              placeholder="kopi 28k gopay dan parkir 3k" />
            {options.length > 0 && (
              <div id="free-opts" className="ss-pop" role="listbox" style={{ right: 'auto', minWidth: 320 }}>
                {options.map((p, i) => (
                  <button key={p.text} type="button" role="option" aria-selected={i === hi} className={`ss-opt${i === hi ? ' hi' : ''}`}
                    onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setHi(i)}>
                    <span className="ellipsis">{p.text}</span><span className="muted small num">{money(p.amount)}</span>
                  </button>
                ))}
              </div>
            )}
            </div>
            <div id="entry-keyboard-hint" className="muted small">Enter to read · Enter again to save · Shift+Enter for a new line · Start typing to reuse a past entry</div>
            <div className="muted small">Examples: nasbung 16k · nasbung 16k @2 (two entries) · nasbung 16k x2 (one entry, 32k) · gaji 8jt bca</div>
            <button className="btn" disabled={!text.trim() || busy} onClick={parse}>Read it</button>
          </div>

          {proposals.map((p, i) => (
            <div key={i} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="row between">
                <b>{p.description || p.raw}</b>
                <b className="num">{p.amount !== null ? money(p.amount) : '—'}</b>
              </div>
              {p.problems.map((m) => <div key={m} className="err">{m}</div>)}
              <div className="row">
                <select className="input" aria-label="Wallet" value={p.walletId ?? ''} onChange={(e) => patch(i, { walletId: Number(e.target.value) || null })}>
                  <option value="">Wallet…</option>
                  {real.map((w) => <option key={w.id} value={w.id}>{w.emoji} {w.name}</option>)}
                </select>
                {p.type === 'transfer' ? (
                  <select className="input" aria-label="To wallet" value={p.toWalletId ?? ''} onChange={(e) => patch(i, { toWalletId: Number(e.target.value) || null })}>
                    <option value="">To…</option>
                    {real.map((w) => <option key={w.id} value={w.id}>{w.emoji} {w.name}</option>)}
                  </select>
                ) : (
                  <select className="input" aria-label="Category" value={p.categoryId ?? ''} onChange={(e) => patch(i, { categoryId: Number(e.target.value) || null })}>
                    <option value="">Category…</option>
                    {categories.filter((c) => c.kind === p.type && !c.archived).map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
                  </select>
                )}
              </div>
              <div className="muted small">{p.type} · {wallet(p.walletId)?.name ?? 'no wallet'}{p.type !== 'transfer' ? ` · ${category(p.categoryId)?.name ?? 'no category'}` : ''}</div>
            </div>
          ))}
          {proposals.length > 0 && (
            <button className="btn" disabled={busy || proposals.some(bad)} onClick={() => save(proposals)}>
              Save {proposals.length} {proposals.length === 1 ? 'entry' : 'entries'}
            </button>
          )}
          </div>
          <aside className="card add-side desk-only" aria-label="Typing shortcuts">
            <div className="muted small" style={{ fontWeight: 700 }}>Typing shortcuts</div>
            {[['nasbung 16k @2', 'two separate entries'], ['nasbung 16k x2', 'one entry, 32.000'], ['gaji 8jt bca', 'income into BCA'], ['kopi 28k dan parkir 3k', 'several items at once'], ['transfer bca ke gopay 500k', 'between your wallets']].map(([a, b]) => (
              <div key={a} className="tip"><b>{a}</b><span className="muted small">{b}</span></div>
            ))}
          </aside>
        </div>
      ) : (
        <TxnForm
          key={formKey}
          busy={busy}
          dockDate={date}
          submitLabel="Save"
          initial={{ type: 'expense', amount: '', walletId: defaultWallet, toWalletId: null, categoryId: null, description: '', date, note: '' }}
          onSubmit={async (v) => {
            setBusy(true);
            setError('');
            try {
              await api.createBulk([{
                type: v.type, amount: toMinor(v.amount), walletId: v.walletId, toWalletId: v.type === 'transfer' ? v.toWalletId : null,
                categoryId: v.type === 'transfer' ? null : v.categoryId, description: v.description, note: v.note || null,
                occurredAt: v.date === today() ? undefined : v.date, source: 'manual',
              }]);
              await reload();
              void loadPast();
              setSaved('Saved 1 entry');
              setFormKey((k) => k + 1);
              setBusy(false);
              onSaved();
            } catch (e) {
              setError(e instanceof ApiError ? e.message : 'Could not save');
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}

