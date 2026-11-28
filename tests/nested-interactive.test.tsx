import { describe, expect, it } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { ModelSelector } from '@/components/create/model-selector';
import { UiProvider } from './helpers/ui-provider';
import { createElement } from 'react';

/**
 * Hydration-safety test: renders the model selector, opens the list, and
 * asserts the DOM contains no nested interactive elements (<button> inside
 * <button>, <a> inside <button>, etc.) — the exact class of invalid HTML
 * that causes React hydration errors.
 */

function findNestedInteractive(root: HTMLElement): string | null {
  const interactive = 'button, a[href], select, input, textarea';
  const els = Array.from(root.querySelectorAll(interactive));
  for (const el of els) {
    for (const other of els) {
      if (other !== el && el.contains(other)) {
        return `${el.tagName.toLowerCase()} contains ${other.tagName.toLowerCase()}`;
      }
    }
  }
  return null;
}

function renderSelector() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(
        I18nProvider,
        null,
        createElement(UiProvider, null, createElement(ModelSelector, { value: undefined, onChange: () => {} })),
      ),
    ),
  );
}

describe('ModelSelector nested-interactive / hydration safety', () => {
  it('trigger button has no nested interactive elements', () => {
    const { container, unmount } = renderSelector();
    const issue = findNestedInteractive(container);
    expect(issue).toBeNull();
    unmount();
  });

  it('open model list has no nested interactive elements (favorite is a sibling)', async () => {
    const { container, getByRole, unmount } = renderSelector();
    // Open the dialog
    fireEvent.click(getByRole('button', { name: /select a model/i }));
    // Wait a tick for the dialog content
    await new Promise((r) => setTimeout(r, 50));
    const issue = findNestedInteractive(container);
    expect(issue).toBeNull();
    unmount();
  });
});
