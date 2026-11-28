'use client';

/**
 * Prompt editor with GLM-5.3-Flash powered enhancement actions.
 * Enhancements are shown for review — never auto-applied.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Wand2, Eraser, Save, History, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';
import { Button, Label, Textarea } from '@/components/ui/primitives';
import type { PromptEnhancement } from '@/lib/types';

export function PromptEditor({
  value,
  onChange,
  kind,
  textareaRef,
}: {
  value: string;
  onChange: (v: string) => void;
  kind: 'image' | 'video';
  /** ref so pages can focus the editor via Ctrl+/ */
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useI18n();
  const [enhancement, setEnhancement] = useState<PromptEnhancement | null>(null);
  const [action, setAction] = useState<string>('');

  const enhanceMutation = useMutation({
    mutationFn: async (act: string) => {
      setAction(act);
      return api.enhancePrompt({ prompt: value, kind, action: act });
    },
    onSuccess: (result) => setEnhancement(result),
    onError: (err) => {
      const msg = err instanceof ClientApiError ? err.userMessage : 'Prompt assistant failed.';
      toast.error(t.errors.title, msg);
    },
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      api.createPromptTemplate({
        title: value.slice(0, 60) || 'Untitled prompt',
        content: value,
        category: kind === 'video' ? 'video' : 'other',
        tags: [],
      }),
    onSuccess: () => toast.success(t.toasts.promptSaved),
    onError: () => toast.error(t.errors.title, 'Could not save prompt.'),
  });

  const applyEnhancement = () => {
    if (enhancement) {
      onChange(enhancement.enhanced);
      setEnhancement(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>{t.common.prompt}</Label>
        <span className="text-[11px] text-muted-foreground">
          {value.length} {t.create.charCount}
        </span>
      </div>

      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t.create.promptPlaceholder}
        rows={6}
        className="resize-y"
        aria-label={t.common.prompt}
      />

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          loading={enhanceMutation.isPending && action === 'enhance'}
          disabled={!value.trim() || enhanceMutation.isPending}
          onClick={() => enhanceMutation.mutate('enhance')}
        >
          <Wand2 className="h-3.5 w-3.5" />
          {t.create.enhance}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={enhanceMutation.isPending && action === 'improve'}
          disabled={!value.trim() || enhanceMutation.isPending}
          onClick={() => enhanceMutation.mutate('improve')}
        >
          {t.create.improve}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={enhanceMutation.isPending && action === 'rewrite'}
          disabled={!value.trim() || enhanceMutation.isPending}
          onClick={() => enhanceMutation.mutate('rewrite')}
        >
          {t.create.rewrite}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={enhanceMutation.isPending && action === 'translate'}
          disabled={!value.trim() || enhanceMutation.isPending}
          onClick={() => enhanceMutation.mutate('translate')}
        >
          {t.create.translate}
        </Button>
        <div className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          disabled={!value.trim()}
          onClick={() => {
            void navigator.clipboard.writeText(value);
            toast.success(t.toasts.promptCopied);
          }}
        >
          {t.common.copy}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!value.trim() || saveMutation.isPending}
          loading={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          <Save className="h-3.5 w-3.5" />
          {t.create.savePrompt}
        </Button>
        <Button size="sm" variant="ghost" disabled={!value} onClick={() => onChange('')} aria-label={t.common.clear}>
          <Eraser className="h-3.5 w-3.5" />
          {t.common.clear}
        </Button>
      </div>

      {enhancement && (
        <div className="rounded-md border border-primary/40 bg-accent/20 p-3 animate-fade-in">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-primary">
            <History className="h-3.5 w-3.5" />
            {t.create.enhancementReady}
          </p>
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap text-xs scrollbar-thin">
            {enhancement.enhanced}
          </p>
          <div className="mt-2 flex gap-1.5">
            <Button size="sm" onClick={applyEnhancement}>
              <Check className="h-3.5 w-3.5" />
              {t.create.apply}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEnhancement(null)}>
              <X className="h-3.5 w-3.5" />
              {t.create.discard}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}