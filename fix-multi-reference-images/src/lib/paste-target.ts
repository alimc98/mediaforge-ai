'use client';

/**
 * Paste-target registry — the shared isolation contract between upload
 * surfaces (multi-reference upload, first/last frame slots, and any future
 * paste-consuming UI) and text entry (the prompt textarea, inputs, …).
 *
 * Guarantees (enforced here, test-covered in tests/paste-target.test.tsx):
 *  1. A clipboard IMAGE paste goes to exactly ONE upload surface — the one
 *     the user last touched (click, focus-in or drag-over).
 *  2. A paste aimed AT a text entry (prompt textarea, text inputs,
 *     contentEditable, role=textbox/searchbox) is NEVER intercepted — the
 *     editor always owns its paste. Focusing text also releases any stale
 *     surface claim (claims are transient).
 *  3. Text-only pastes never reach upload handlers and never consume a
 *     claim, so a following image paste still routes correctly.
 *
 * Consumers mount the contract with usePasteTarget() and wire the returned
 * claim handlers onto their container element.
 */

import { useCallback, useEffect, useId } from 'react';

let activePasteTargetId: string | null = null;

/** Claim paste targeting for a surface (call from pointer/focus/drag). */
export function claimPasteTarget(targetId: string): void {
  activePasteTargetId = targetId;
}

/** Release the claim if it currently belongs to the given surface. */
export function releasePasteTarget(targetId: string): void {
  if (activePasteTargetId === targetId) activePasteTargetId = null;
}

/** The current paste target, or null when no surface has claimed it. */
export function getPasteTarget(): string | null {
  return activePasteTargetId;
}

/** True when the given surface currently owns clipboard paste. */
export function ownsPaste(targetId: string): boolean {
  return activePasteTargetId === targetId;
}

/** For TESTS ONLY — reset the module-level registry. */
export function resetPasteTargetForTests(): void {
  activePasteTargetId = null;
}

/**
 * True when a paste/focus event target is a text-entry element (textarea,
 * text input, contentEditable, role=textbox/searchbox). Such targets ALWAYS
 * own their clipboard paste — upload surfaces must never intercept it.
 * Non-text input types (button, checkbox, file, …) are NOT text entries.
 */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  // contenteditable=""/"true"/"plaintext-only" are editable; "false"/"inherit" are not.
  // (jsdom's isContentEditable is unreliable — check the attribute as well.)
  const editable = target.getAttribute('contenteditable');
  if (target.isContentEditable || editable === 'true' || editable === '' || editable === 'plaintext-only') return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target.getAttribute('type') ?? 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range'].includes(type);
  }
  const role = target.getAttribute('role');
  return role === 'textbox' || role === 'searchbox';
}

/**
 * Extract image Files from a paste event's clipboard items.
 * Returns an empty array when the clipboard holds no image content —
 * callers treat that as "not ours" and leave the paste untouched.
 */
export function imageFilesFrom(event: ClipboardEvent): File[] {
  return Array.from(event.clipboardData?.items ?? [])
    .filter((i) => i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null);
}

/**
 * Join the paste-isolation contract. Returns stable handlers to wire onto
 * the surface's container plus an event-filter for its paste listener:
 *
 *   const pasteTarget = usePasteTarget();
 *   <div
 *     onPointerDown={pasteTarget.claim}
 *     onFocusCapture={pasteTarget.claim}
 *     onDragOver={(e) => { e.preventDefault(); pasteTarget.claim(); }}
 *   >
 *
 *   useEffect(() => {
 *     const onPaste = (e: ClipboardEvent) => {
 *       if (pasteTarget.shouldIgnorePaste(e)) return; // text entry / other surface
 *       const files = imageFilesFrom(e);
 *       if (files.length === 0) return;               // text-only paste
 *       e.preventDefault();
 *       handleFiles(files);
 *     };
 *     window.addEventListener('paste', onPaste);
 *     return () => window.removeEventListener('paste', onPaste);
 *   }, [...]);
 */
export function usePasteTarget(): {
  claim: () => void;
  shouldIgnorePaste: (e: ClipboardEvent) => boolean;
} {
  const targetId = useId();

  const claim = useCallback(() => claimPasteTarget(targetId), [targetId]);

  // Transient claims: focusing a text entry releases the surface's claim so
  // the editor owns the next paste; unmount releases it too. Paste handlers
  // re-check the live event target via shouldIgnorePaste as a second guard.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if (isTextEntry(e.target)) releasePasteTarget(targetId);
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      releasePasteTarget(targetId);
    };
  }, [targetId]);

  const shouldIgnorePaste = useCallback(
    (e: ClipboardEvent) => {
      if (isTextEntry(e.target)) return true; // editor owns this paste
      if (activePasteTargetId === null) claimPasteTarget(targetId); // default: topmost surface wins
      return activePasteTargetId !== targetId;
    },
    [targetId],
  );

  return { claim, shouldIgnorePaste };
}
