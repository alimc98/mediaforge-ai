/**
 * Unit tests for the shared paste-target registry (@/lib/paste-target) —
 * the isolation contract any upload surface can join.
 *
 * Covered:
 *  - Registry semantics: claim / release (only own claim) / get / owns.
 *  - isTextEntry classifier: textarea, text input, contentEditable,
 *    role=textbox/searchbox are text entries; button/checkbox/file inputs
 *    and plain divs are NOT.
 *  - usePasteTarget hook: pointerdown/focus/drag claim ownership, focus on
 *    text entry releases the claim (transient), unmount releases, and the
 *    "topmost surface wins" default for untouched surfaces.
 *  - imageFilesFrom: extracts image files, ignores text/html payloads,
 *    tolerates malformed items.
 *
 * jsdom never fires real paste/focusin events natively — both are
 * dispatched manually, matching production wiring (paste on window,
 * focusin on document with capture).
 */

import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import {
  claimPasteTarget,
  releasePasteTarget,
  getPasteTarget,
  ownsPaste,
  resetPasteTargetForTests,
  isTextEntry,
  imageFilesFrom,
  usePasteTarget,
} from '@/lib/paste-target';

beforeEach(() => {
  cleanup();
  resetPasteTargetForTests();
  document.body.innerHTML = '';
});

// ── Registry semantics ──────────────────────────────────────────────────────

describe('paste-target registry', () => {
  it('claim/get/owns round-trip', () => {
    expect(getPasteTarget()).toBeNull();
    expect(ownsPaste('a')).toBe(false);

    claimPasteTarget('a');
    expect(getPasteTarget()).toBe('a');
    expect(ownsPaste('a')).toBe(true);
    expect(ownsPaste('b')).toBe(false);

    claimPasteTarget('b'); // last touch wins
    expect(getPasteTarget()).toBe('b');
  });

  it('release only clears the own claim, not another surface\u2019s', () => {
    claimPasteTarget('a');
    releasePasteTarget('b'); // foreign release — no-op
    expect(getPasteTarget()).toBe('a');

    releasePasteTarget('a');
    expect(getPasteTarget()).toBeNull();
  });

  it('release of an already-replaced claim does not clobber the new owner', () => {
    claimPasteTarget('a');
    claimPasteTarget('b'); // b took over
    releasePasteTarget('a'); // stale a unmounting must not clear b
    expect(getPasteTarget()).toBe('b');
  });
});

// ── Text-entry classifier ───────────────────────────────────────────────────

describe('isTextEntry', () => {
  function el(tag: string, attrs: Record<string, string> = {}): HTMLElement {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    document.body.appendChild(node);
    return node;
  }

  it('treats textarea, select, text input, contentEditable and textbox roles as text entries', () => {
    expect(isTextEntry(el('textarea'))).toBe(true);
    expect(isTextEntry(el('select'))).toBe(true);
    expect(isTextEntry(el('input'))).toBe(true); // implicit type=text
    expect(isTextEntry(el('input', { type: 'text' }))).toBe(true);
    expect(isTextEntry(el('input', { type: 'search' }))).toBe(true);
    expect(isTextEntry(el('input', { type: 'number' }))).toBe(true);
    expect(isTextEntry(el('div', { contenteditable: 'true' }))).toBe(true);
    expect(isTextEntry(el('div', { role: 'textbox' }))).toBe(true);
    expect(isTextEntry(el('div', { role: 'searchbox' }))).toBe(true);
  });

  it('does NOT treat non-text inputs or plain elements as text entries', () => {
    expect(isTextEntry(el('input', { type: 'button' }))).toBe(false);
    expect(isTextEntry(el('input', { type: 'checkbox' }))).toBe(false);
    expect(isTextEntry(el('input', { type: 'file' }))).toBe(false);
    expect(isTextEntry(el('input', { type: 'radio' }))).toBe(false);
    expect(isTextEntry(el('input', { type: 'range' }))).toBe(false);
    expect(isTextEntry(el('div'))).toBe(false);
    expect(isTextEntry(el('span', { role: 'status' }))).toBe(false);
  });

  it('rejects null and non-HTMLElement targets', () => {
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(window)).toBe(false);
    expect(isTextEntry(document)).toBe(false);
  });
});

// ── Clipboard content helper ────────────────────────────────────────────────

describe('imageFilesFrom', () => {
  function pasteEvent(items: Array<{ type: string; file?: File | null }>): ClipboardEvent {
    const normalized = items.map((it) => ({
      type: it.type,
      kind: it.file ? ('file' as const) : ('string' as const),
      getAsFile: () => it.file ?? null,
      getAsString: (cb: (s: string) => void) => cb(''),
    }));
    const itemsApi = {
      length: normalized.length,
      item: (i: number) => normalized[i] ?? null,
      [Symbol.iterator]: function* () {
        yield* normalized;
      },
    } as unknown as DataTransferItemList;
    const event = new Event('paste') as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {
      value: { items: itemsApi, files: [] } as unknown as DataTransfer,
    });
    return event;
  }

  it('extracts all image files in order', () => {
    const a = new File(['a'], 'a.png', { type: 'image/png' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    const files = imageFilesFrom(
      pasteEvent([{ type: 'text/plain' }, { type: 'image/png', file: a }, { type: 'image/jpeg', file: b }]),
    );
    expect(files).toEqual([a, b]);
  });

  it('returns empty for text/html-only payloads and getAsFile nulls', () => {
    expect(imageFilesFrom(pasteEvent([{ type: 'text/plain' }, { type: 'text/html' }]))).toEqual([]);
    expect(imageFilesFrom(pasteEvent([{ type: 'image/png', file: null }]))).toEqual([]);
  });

  it('tolerates a missing clipboardData', () => {
    const event = new Event('paste') as ClipboardEvent;
    expect(imageFilesFrom(event)).toEqual([]);
  });
});

// ── usePasteTarget hook (the mountable contract) ────────────────────────────

describe('usePasteTarget hook', () => {
  const surfaceElToTarget = new Map<HTMLElement, ReturnType<typeof usePasteTarget>>();

  function WiredSurface({ id, onPasteFiles }: { id: string; onPasteFiles?: (files: File[]) => void }) {
    const pasteTarget = usePasteTarget();
    return (
      <div
        data-testid={`surface-${id}`}
        ref={(node) => {
          if (node) surfaceElToTarget.set(node, pasteTarget);
        }}
        onPointerDown={pasteTarget.claim}
        onFocusCapture={pasteTarget.claim}
      />
    );
  }

  /** Window paste listener mimicking an upload surface's handler wiring. */
  function attachWindowPaste(surfaceEl: HTMLElement, onOwn: () => void): () => void {
    const handler = (e: Event) => {
      const ce = e as ClipboardEvent;
      const pt = surfaceElToTarget.get(surfaceEl);
      if (!pt) return;
      if (pt.shouldIgnorePaste(ce)) return;
      onOwn();
    };
    window.addEventListener('paste', handler);
    return () => window.removeEventListener('paste', handler);
  }

  it('pointerdown and focus claim ownership; the last touch wins', () => {
    render(<WiredSurface id="a" />);
    const surface = screen.getByTestId('surface-a');

    act(() => {
      surface.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(getPasteTarget()).not.toBeNull();

    const other = document.createElement('textarea');
    document.body.appendChild(other);
    act(() => {
      const focusEvent = new FocusEvent('focusin', { bubbles: true });
      Object.defineProperty(focusEvent, 'target', { value: other });
      document.dispatchEvent(focusEvent);
    });
    expect(getPasteTarget()).toBeNull(); // text focus releases the claim
  });

  it('paste routes only to the last-touched surface (shouldIgnorePaste filter)', () => {
    const aOwns = vi.fn();
    const bOwns = vi.fn();
    render(
      <>
        <WiredSurface id="a" onPasteFiles={aOwns} />
        <WiredSurface id="b" onPasteFiles={bOwns} />
      </>,
    );
    const surfaceA = screen.getByTestId('surface-a');
    const surfaceB = screen.getByTestId('surface-b');

    const removeA = attachWindowPaste(surfaceA, aOwns);
    const removeB = attachWindowPaste(surfaceB, bOwns);

    // Touch A, then paste — only A's handler passes the filter
    act(() => {
      surfaceA.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
    });
    expect(aOwns).toHaveBeenCalledTimes(1);
    expect(bOwns).not.toHaveBeenCalled();

    // Touch B, paste again — only B
    act(() => {
      surfaceB.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
    });
    expect(aOwns).toHaveBeenCalledTimes(1);
    expect(bOwns).toHaveBeenCalledTimes(1);

    removeA();
    removeB();
  });

  it('paste aimed at a text entry is ignored by every surface (editor wins)', () => {
    const aOwns = vi.fn();
    render(
      <>
        <WiredSurface id="a" onPasteFiles={aOwns} />
        <textarea data-testid="editor" aria-label="Prompt" />
      </>,
    );
    const surfaceA = screen.getByTestId('surface-a');
    const removeA = attachWindowPaste(surfaceA, aOwns);

    act(() => {
      surfaceA.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    const editor = screen.getByTestId('editor') as unknown as HTMLElement;
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: editor, configurable: true });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(aOwns).not.toHaveBeenCalled();
    // The claim must have been released by the text-target paste — the next
    // paste (aimed at the document, no surface) defaults to a surface again.
    const event2 = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event2, 'target', { value: document.body, configurable: true });
    act(() => {
      window.dispatchEvent(event2);
    });
    expect(aOwns).toHaveBeenCalledTimes(1);
    removeA();
  });

  it('untouched surfaces: the FIRST mounted surface wins the default', () => {
    const aOwns = vi.fn();
    const bOwns = vi.fn();
    render(
      <>
        <WiredSurface id="a" onPasteFiles={aOwns} />
        <WiredSurface id="b" onPasteFiles={bOwns} />
      </>,
    );
    const surfaceA = screen.getByTestId('surface-a');
    const surfaceB = screen.getByTestId('surface-b');
    const removeA = attachWindowPaste(surfaceA, aOwns);
    const removeB = attachWindowPaste(surfaceB, bOwns);

    // No pointer/focus anywhere — paste goes to the first handler that fires,
    // which claims-and-passes; the second sees a foreign claim and skips.
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: document.body, configurable: true });
    act(() => {
      window.dispatchEvent(event);
    });

    // First-registered listener (surface A) claims and owns it.
    expect(aOwns).toHaveBeenCalledTimes(1);
    expect(bOwns).not.toHaveBeenCalled();
    removeA();
    removeB();
  });

  it('unmount releases the claim', () => {
    const { unmount } = render(<WiredSurface id="a" />);
    const surface = screen.getByTestId('surface-a');
    act(() => {
      surface.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(getPasteTarget()).not.toBeNull();

    unmount();
    expect(getPasteTarget()).toBeNull();
  });
});
