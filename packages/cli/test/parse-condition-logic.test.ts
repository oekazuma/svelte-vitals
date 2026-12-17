import { describe, it, expect } from 'vitest';
import { unsatisfiable, type Cond } from '../src/providers/source/parse.js';

const t = (name: string): Cond => ({ t: name });
const eq = (name: string, v: string): Cond => ({ e: name, v });
const not = (c: Cond): Cond => ({ not: c });
const refs = (n: number): Cond[] => Array.from({ length: n }, (_, i) => t(`r${i}`));

describe('unsatisfiable', () => {
  it('holds a lone reference satisfiable and a reference against its negation not', () => {
    expect(unsatisfiable([t('a')])).toBe(false);
    expect(unsatisfiable([not(t('a'))])).toBe(false);
    expect(unsatisfiable([t('a'), not(t('a'))])).toBe(true);
    expect(unsatisfiable([t('a'), not(t('b'))])).toBe(false);
  });

  it('reads boolean literals as themselves', () => {
    expect(unsatisfiable([{ k: true }])).toBe(false);
    expect(unsatisfiable([{ k: false }])).toBe(true);
    expect(unsatisfiable([t('a'), { k: false }])).toBe(true);
  });

  it('treats each opaque test as its own free variable', () => {
    expect(unsatisfiable([{ o: 0 }, not({ o: 0 })])).toBe(true);
    expect(unsatisfiable([{ o: 0 }, not({ o: 1 })])).toBe(false);
  });

  it('lets one reference equal at most one literal', () => {
    expect(unsatisfiable([eq('x', '1')])).toBe(false);
    expect(unsatisfiable([eq('x', '1'), eq('x', '2')])).toBe(true);
    expect(unsatisfiable([eq('x', '1'), not(eq('x', '1'))])).toBe(true);
  });

  it('leaves a reference free to equal a literal nothing mentions', () => {
    expect(unsatisfiable([not(eq('x', '1'))])).toBe(false);
    expect(unsatisfiable([not(eq('x', '1')), not(eq('x', '2'))])).toBe(false);
  });

  it('keeps different references independent', () => {
    expect(unsatisfiable([eq('x', '1'), eq('y', '2')])).toBe(false);
    expect(unsatisfiable([eq('x', '1'), not(eq('y', '2'))])).toBe(false);
    expect(unsatisfiable([not(eq('x', '1')), eq('y', '2'), eq('y', '3')])).toBe(true);
    expect(unsatisfiable([eq('x', '1'), eq('y', '2'), not(eq('y', '2')), t('z')])).toBe(true);
  });

  it('finds a satisfying assignment that needs a later value of a later reference', () => {
    expect(unsatisfiable([eq('x', '1'), not(eq('y', '2'))])).toBe(false);
    expect(unsatisfiable([t('a'), eq('x', '1'), eq('y', '2'), not(eq('x', '1')), not(eq('y', '2'))])).toBe(true);
    expect(unsatisfiable([t('a'), eq('x', '1'), eq('y', '2'), eq('z', '3'), not(eq('z', '4'))])).toBe(false);
  });

  it('reads and, or and not as connectives', () => {
    expect(unsatisfiable([{ or: [t('a'), t('b')] }, not(t('a')), not(t('b'))])).toBe(true);
    expect(unsatisfiable([{ or: [t('a'), t('b')] }, not(t('a'))])).toBe(false);
    expect(unsatisfiable([{ and: [t('a'), not(t('a'))] }])).toBe(true);
    expect(unsatisfiable([{ and: [t('a'), t('b')] }, not(t('b'))])).toBe(true);
    expect(unsatisfiable([{ and: [t('a'), t('b')] }])).toBe(false);
    expect(unsatisfiable([not({ or: [t('a'), t('b')] }), t('a')])).toBe(true);
  });

  it('decides twelve references and gives up on more', () => {
    expect(unsatisfiable([...refs(11), t('a'), not(t('a'))])).toBe(true);
    expect(unsatisfiable([...refs(12), t('a'), not(t('a'))])).toBe(false);
  });

  it('gives up sooner when a reference has several literals', () => {
    // Ten references times three values of `x` (two literals and the other) make 3072 cases.
    expect(unsatisfiable([...refs(9), eq('x', '1'), eq('x', '2'), t('a'), not(t('a'))])).toBe(true);
    // Eleven references make 6144.
    expect(unsatisfiable([...refs(10), eq('x', '1'), eq('x', '2'), t('a'), not(t('a'))])).toBe(false);
  });
});
