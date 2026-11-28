/**
 * Paste isolation between upload slots and text entry (the prompt editor).
 *
 * Guarantees under test:
 *  1. Pasting an IMAGE while a text entry (prompt textarea, text input,
 *     contentEditable, role=textbox) is focused NEVER inserts into upload
 *     slots — the editor owns the paste (transient claims: focus on text
 *     releases the slot claim; the handler also re-checks the live target).
 *  2. Pasting TEXT never triggers upload handlers (no claim consumption,
 *     no upload, no change to any slot) and no default-claim is created.
 *
 * jsdom never fires real `paste` or `focusin` events natively, so both are
 * dispatched manually — matching the production wiring:
 *   - `paste` on window (upload components listen there)
 *   - `focusin` on document with capture (useTransientPasteClaim listens there)
 */

import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n';
import { resetPasteTargetForTests } from '@/lib/paste-target';
import {
  MultiImageUpload,
  ImageUpload,
  type UploadedImage,
} from '@/components/create/image-upload';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

function makeImage(overrides: Partial<UploadedImage> = {}): UploadedImage {
  return { dataUrl: PNG, name: 'ref.png', width: 32, height: 32, ...overrides };
}

/** Build a synthetic paste ClipboardEvent with given items. */
function pasteEvent(
  rawItems: Array<{ type: string; file?: File; text?: string }>,
  target: Element,
): ClipboardEvent {
  // Normalize to pseudo-DataTransferItems (with getAsFile/getAsString).
  const items = rawItems.map((it) => ({
    type: it.type,
    kind: it.file ? ('file' as const) : ('string' as const),
    getAsFile: () => it.file ?? null,
    getAsString: (cb: (s: string) => void) => cb(it.text ?? ''),
  }));
  const files: File[] = [];
  const itemsApi = {
    length: items.length,
    item: (i: number) => items[i] ?? null,
    [Symbol.iterator]: function* () {
      yield* items;
    },
  } as unknown as DataTransferItemList;
  const dt = {
    items: itemsApi,
    files,
    getData: () => '',
  } as unknown as DataTransfer;
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperties(event, {
    clipboardData: { value: dt },
    target: { value: target, configurable: true },
    currentTarget: { value: window, configurable: true },
  });
  return event;
}

function dispatchPaste(event: ClipboardEvent): boolean {
  return window.dispatchEvent(event);
}

/** Simulate the browser focusing a text entry (fires document focusin, capture). */
function focusElement(el: Element): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== el) active.blur();
  const event = new FocusEvent('focusin', { bubbles: true, composed: true });
  Object.defineProperty(event, 'target', { value: el, configurable: true });
  document.dispatchEvent(event);
}

function imageFile(name = 'a.png'): File {
  return new File(['x'], name, { type: 'image/png' });
}

// jsdom cannot decode images; stub Image so fileToUploadedImage resolves.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_v: string) {
    queueMicrotask(() => this.onload?.());
  }
}

beforeEach(() => {
  cleanup();
  resetPasteTargetForTests();
  document.body.innerHTML = '';
  vi.stubGlobal('Image', FakeImage);
});

function Harness({
  onChange,
  onSingleChange,
}: {
  onChange?: (imgs: UploadedImage[]) => void;
  onSingleChange?: (img: UploadedImage | null) => void;
}) {
  return (
    <I18nProvider>
      <div>
        <textarea data-testid="prompt-editor" aria-label="Prompt" />
        <MultiImageUpload value={[]} onChange={onChange ?? (() => {})} max={14} label="refs" />
        <ImageUpload value={null} onChange={onSingleChange ?? (() => {})} label="frame" compact />
      </div>
    </I18nProvider>
  );
}

describe('paste isolation: image paste while prompt textarea is focused', () => {
  it('never reaches upload slots — editor owns the paste', async () => {
    const onMultiChange = vi.fn();
    const onSingleChange = vi.fn();
    render(<Harness onChange={onMultiChange} onSingleChange={onSingleChange} />);

    const editor = screen.getByTestId('prompt-editor');
    // Touch the upload slot first, so the only way the paste is safe is via release
    const uploadSlot = screen.getByLabelText('refs');
    act(() => {
      uploadSlot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    // Focus the prompt textarea — transient claim must be released
    act(() => {
      focusElement(editor);
    });

    // Paste an IMAGE targeted at the focused textarea
    let defaultPrevented = false;
    const file = imageFile();
    const event = pasteEvent([{ type: 'image/png', file }], editor);
    act(() => {
      defaultPrevented = !dispatchPaste(event);
    });

    expect(defaultPrevented).toBe(false); // browser default (insert into editor) stands
    expect(onMultiChange).not.toHaveBeenCalled();
    expect(onSingleChange).not.toHaveBeenCalled();
  });

  it('paste targeted at a text input and contentEditable is equally untouched', () => {
    const onMultiChange = vi.fn();
    const onSingleChange = vi.fn();
    render(<Harness onChange={onMultiChange} onSingleChange={onSingleChange} />);

    const textInput = document.createElement('input');
    textInput.setAttribute('type', 'text');
    document.body.appendChild(textInput);
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);

    for (const target of [textInput, editable]) {
      const event = pasteEvent([{ type: 'image/png', file: imageFile() }], target);
      act(() => {
        dispatchPaste(event);
      });
      expect(onMultiChange).not.toHaveBeenCalled();
      expect(onSingleChange).not.toHaveBeenCalled();
    }
  });

  it('after focusing back on the upload slot, image paste works again (claim re-established)', async () => {
    const onMultiChange = vi.fn();
    render(<Harness onChange={onMultiChange} />);

    const uploadSlot = screen.getByLabelText('refs');
    const editor = screen.getByTestId('prompt-editor');

    act(() => {
      focusElement(editor);
    });
    act(() => {
      dispatchPaste(pasteEvent([{ type: 'image/png', file: imageFile() }], editor));
    });
    expect(onMultiChange).not.toHaveBeenCalled();

    // Touch the slot again (pointerdown = claim)
    act(() => {
      uploadSlot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    dispatchPaste(pasteEvent([{ type: 'image/png', file: imageFile('b.png') }], uploadSlot));

    await waitFor(() => expect(onMultiChange).toHaveBeenCalledTimes(1));
    expect(onMultiChange).toHaveBeenCalledWith([expect.objectContaining({ name: 'b.png' })]);
  });
});

describe('paste isolation: text paste never triggers upload handlers', () => {
  it('no upload change, no default prevention even with an active slot claim', async () => {
    const onMultiChange = vi.fn();
    const onSingleChange = vi.fn();
    render(<Harness onChange={onMultiChange} onSingleChange={onSingleChange} />);

    const uploadSlot = screen.getByLabelText('refs');
    act(() => {
      uploadSlot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    // TEXT paste targeted at the slot container itself (worst case) — must not be consumed
    const event = pasteEvent([{ type: 'text/plain', text: 'a dark forest' }], uploadSlot);
    let defaultPrevented = false;
    act(() => {
      defaultPrevented = !dispatchPaste(event);
    });

    expect(defaultPrevented).toBe(false);
    expect(onMultiChange).not.toHaveBeenCalled();
    expect(onSingleChange).not.toHaveBeenCalled();

    // And it must not consume/create the claim: a following image paste is still handled
    dispatchPaste(pasteEvent([{ type: 'image/png', file: imageFile('c.png') }], uploadSlot));
    await waitFor(() => expect(onMultiChange).toHaveBeenCalledTimes(1));
  });

  it('html-only clipboard payload (no image items) is ignored', () => {
    const onMultiChange = vi.fn();
    const onSingleChange = vi.fn();
    render(<Harness onChange={onMultiChange} onSingleChange={onSingleChange} />);

    const uploadSlot = screen.getByLabelText('refs');
    act(() => {
      dispatchPaste(pasteEvent([{ type: 'text/html', text: '<b>hi</b>' }], uploadSlot));
    });
    expect(onMultiChange).not.toHaveBeenCalled();
    expect(onSingleChange).not.toHaveBeenCalled();
  });
});
