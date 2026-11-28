'use client';

/**
 * Prompt Library — save, edit, tag, search, and reuse prompts.
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Library, Plus, Pencil, Trash2, Copy, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';
import { Badge, Button, Card, Input, Label, EmptyState, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/dialog';
import type { PromptCategory, PromptTemplate } from '@/lib/types';

const CATEGORIES: PromptCategory[] = [
  'cinematic',
  'portrait',
  'product',
  'architecture',
  'fantasy',
  'anime',
  'realistic',
  'marketing',
  'social-media',
  'video',
  'other',
];

export default function PromptsPage() {
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | PromptCategory>('all');
  const [editing, setEditing] = useState<PromptTemplate | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ title: '', content: '', category: 'other' as PromptCategory, tags: '' });

  const { data, isLoading } = useQuery({ queryKey: ['prompts'], queryFn: () => api.getPromptTemplates() });

  const prompts = useMemo(() => {
    let list = data?.prompts ?? [];
    if (category !== 'all') list = list.filter((p) => p.category === category);
    const q = search.toLowerCase().trim();
    if (q) {
      list = list.filter(
        (p) => p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q) || p.tags.some((tag) => tag.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [data, category, search]);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['prompts'] });

  const saveMutation = useMutation({
    mutationFn: () => {
      const body = {
        title: form.title.trim() || 'Untitled',
        content: form.content,
        category: form.category,
        tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
      };
      return editing ? api.updatePromptTemplate(editing.id, body) : api.createPromptTemplate(body);
    },
    onSuccess: () => {
      toast.success(t.toasts.promptSaved);
      setCreating(false);
      setEditing(null);
      invalidate();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePromptTemplate(id),
    onSuccess: () => {
      toast.success(t.toasts.deleted);
      invalidate();
    },
  });

  const openEditor = (p?: PromptTemplate) => {
    setEditing(p ?? null);
    setForm(
      p
        ? { title: p.title, content: p.content, category: p.category, tags: p.tags.join(', ') }
        : { title: '', content: '', category: 'other', tags: '' },
    );
    setCreating(true);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t.prompts.title}</h1>
        <Button size="sm" onClick={() => openEditor()}>
          <Plus className="h-3.5 w-3.5" />
          {t.prompts.newPrompt}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.common.search}
          className="min-w-52 flex-1"
          aria-label={t.common.search}
        />
        <Select value={category} onChange={(e) => setCategory(e.target.value as 'all' | PromptCategory)} className="w-44">
          <option value="all">{t.common.all}</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t.prompts.categories[c]}
            </option>
          ))}
        </Select>
      </div>

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : prompts.length === 0 ? (
        <EmptyState
          icon={<Library className="h-8 w-8" />}
          title={t.prompts.empty}
          hint={t.prompts.emptyHint}
          action={<Button onClick={() => openEditor()}>{t.prompts.newPrompt}</Button>}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {prompts.map((p) => (
            <Card key={p.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-medium">{p.title}</p>
                <Badge variant="secondary">{t.prompts.categories[p.category]}</Badge>
              </div>
              <p className="mt-2 line-clamp-3 flex-1 text-xs text-muted-foreground">{p.content}</p>
              {p.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {p.tags.map((tag) => (
                    <Badge key={tag} variant="outline">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
              <div className="mt-3 flex gap-1.5">
                <Button
                  size="sm"
                  onClick={() => router.push(`/create?prompt=${encodeURIComponent(p.content)}`)}
                >
                  <Play className="h-3.5 w-3.5" />
                  {t.prompts.usePrompt}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => openEditor(p)} aria-label={t.common.edit}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard.writeText(p.content);
                    toast.success(t.toasts.promptCopied);
                  }}
                  aria-label={t.common.copy}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => deleteMutation.mutate(p.id)}
                  aria-label={t.common.delete}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={editing ? t.common.edit : t.prompts.newPrompt}
      >
        <div className="space-y-3">
          <div>
            <Label className="mb-1 block">{t.prompts.titlePlaceholder}</Label>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div>
            <Label className="mb-1 block">{t.common.prompt}</Label>
            <textarea
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              rows={5}
              placeholder={t.prompts.contentPlaceholder}
              className="w-full rounded-md border border-input bg-transparent p-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="mb-1 block">{t.prompts.category}</Label>
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as PromptCategory })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t.prompts.categories[c]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="mb-1 block">{t.prompts.tags}</Label>
              <Input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="a, b, c" />
            </div>
          </div>
          <Button
            className={cn('w-full')}
            loading={saveMutation.isPending}
            disabled={!form.content.trim()}
            onClick={() => saveMutation.mutate()}
          >
            {t.common.save}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}