import { describe, expect, it } from 'vitest';

// The page belongs to the browser TS project; Vitest loads its TSX directly.
const pageModule = '../web/src/pages/Add.tsx';
const pageModule2 = await import(pageModule);
const { typedEntryAction } = pageModule2;

const enter = { key: 'Enter', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false };
const entry = { raw: 'sayur 29k', description: 'Sayur', type: 'expense', amount: 2_900_000, walletId: 1, categoryId: 2, toWalletId: null, problems: [] };

describe('typed entry keyboard shortcut', () => {
  it('reads text before preview and saves valid entries after preview', () => {
    expect(typedEntryAction(enter, 'sayur 29k', [], false)).toBe('read');
    expect(typedEntryAction(enter, 'sayur 29k', [entry], false)).toBe('save');
  });

  it('does not submit blank text, busy operations, or invalid entries', () => {
    expect(typedEntryAction(enter, '  ', [], false)).toBeNull();
    expect(typedEntryAction(enter, 'sayur 29k', [], true)).toBeNull();
    expect(typedEntryAction(enter, 'sayur 29k', [entry], true)).toBeNull();
    for (const patch of [{ amount: null }, { walletId: null }, { categoryId: null }, { problems: ['Missing amount'] }, { type: 'transfer' as const, toWalletId: null }]) {
      expect(typedEntryAction(enter, 'sayur 29k', [{ ...entry, ...patch }], false)).toBeNull();
    }
    expect(typedEntryAction(enter, 'transfer 29k', [{ ...entry, type: 'transfer', categoryId: null, toWalletId: 3 }], false)).toBe('save');
  });

  it('preserves newlines, modified keys, composition, and held Enter', () => {
    for (const patch of [{ key: 'a' }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
      expect(typedEntryAction({ ...enter, ...patch }, 'sayur 29k', [entry], false)).toBeNull();
    }
  });
});

describe('typed entry autocomplete', () => {
  const { pastEntries, completions, currentSegment, plainAmount } = pageModule2;
  const past = pastEntries([
    { description: 'Nasbung', amount: 1_600_000, type: 'expense' },
    { description: 'Nasi ayam', amount: 1_800_000, type: 'expense' },
    { description: 'nasbung', amount: 1_500_000, type: 'expense' },
    { description: 'Gaji', amount: 800_000_000, type: 'income' },
  ]);

  it('merges case-insensitively, keeps the latest amount, ranks by use', () => {
    expect(completions(past, 'Nas').map((p: { text: string }) => p.text)).toEqual(['Nasbung', 'Nasi ayam']);
    expect(completions(past, 'nas')[0].amount).toBe(1_600_000);
  });

  it('stays quiet for short text, amounts and exact matches', () => {
    expect(completions(past, 'n')).toEqual([]);
    expect(completions(past, 'nasbung 16k')).toEqual([]);
    expect(completions(past, 'nasbung')).toEqual([]);
  });

  it('completes only the item being typed and writes amounts the parser reads', () => {
    expect(currentSegment('kopi 28k gopay dan par')).toBe('par');
    expect(currentSegment('kopi 28k\nnas')).toBe('nas');
    expect([plainAmount(1_600_000), plainAmount(800_000_000), plainAmount(1_650_000)]).toEqual(['16k', '8jt', '16500']);
  });
});
