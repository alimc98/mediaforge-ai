'use client';

/**
 * Settings — General, API, Storage, Generation, Privacy sections.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Settings as SettingsIcon, KeyRound, Database, SlidersHorizontal, ShieldCheck, Boxes } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';
import { Badge, Button, Card, Input, Label, Select, Skeleton, Switch } from '@/components/ui/primitives';
import type { AppSettings, GenerationType } from '@/lib/types';

type Section = 'general' | 'api' | 'models' | 'updates' | 'storage' | 'generation' | 'privacy';

export default function SettingsPage() {
  const { t, language, setLanguage } = useI18n();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>('general');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [local, setLocal] = useState<AppSettings | null>(null);

  const { data: settingsData, isLoading } = useQuery({ queryKey: ['settings'], queryFn: () => api.getSettings() });
  const { data: keyData } = useQuery({ queryKey: ['apikey'], queryFn: () => api.getApiKeyState() });

  useEffect(() => {
    if (settingsData?.settings) setLocal(settingsData.settings);
  }, [settingsData]);

  const patchMutation = useMutation({
    mutationFn: (patch: Partial<AppSettings>) => api.patchSettings(patch),
    onSuccess: (data) => {
      setLocal(data.settings);
      toast.success(t.settings.saved);
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const setKeyMutation = useMutation({
    mutationFn: () => api.setApiKey(apiKeyInput),
    onSuccess: () => {
      toast.success(t.settings.keySaved);
      setApiKeyInput('');
      void queryClient.invalidateQueries({ queryKey: ['apikey'] });
    },
    onError: (err) => toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const validateMutation = useMutation({
    mutationFn: () => api.validateApiKey(),
    onSuccess: (result) => {
      if (result.valid) toast.success(t.settings.keyValidated);
      else toast.error(t.settings.invalidKey);
      void queryClient.invalidateQueries({ queryKey: ['apikey'] });
    },
    onError: (err) => toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const removeKeyMutation = useMutation({
    mutationFn: () => api.removeApiKey(),
    onSuccess: () => {
      toast.success(t.settings.keyRemoved);
      void queryClient.invalidateQueries({ queryKey: ['apikey'] });
    },
  });

  const patch = (p: Partial<AppSettings>) => patchMutation.mutate(p);

  const sections: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: t.settings.general, icon: <SettingsIcon className="h-4 w-4" /> },
    { id: 'api', label: t.settings.api, icon: <KeyRound className="h-4 w-4" /> },
    { id: 'models', label: 'Models', icon: <Boxes className="h-4 w-4" /> },
    { id: 'updates', label: 'Updates', icon: <RefreshCw className="h-4 w-4" /> },
    { id: 'storage', label: t.settings.storage, icon: <Database className="h-4 w-4" /> },
    { id: 'generation', label: t.settings.generation, icon: <SlidersHorizontal className="h-4 w-4" /> },
    { id: 'privacy', label: t.settings.privacy, icon: <ShieldCheck className="h-4 w-4" /> },
  ];

  if (isLoading || !local) {
    return (
      <div className="mx-auto max-w-4xl space-y-3">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const keyState = keyData?.state;

  // Section ids must match the Section union type; the "models" and "updates"
  // sections are independent feature panels (model sync / app updates).

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">{t.settings.title}</h1>
      {keyData?.mockMode && <Badge variant="warning">{t.settings.mockModeActive}</Badge>}

      <div className="flex flex-wrap gap-1.5">
        {sections.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={cn(
              'flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition-colors',
              section === s.id ? 'border-primary/60 bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/40',
            )}
          >
            {s.icon}
            {s.label}
          </button>
        ))}
      </div>

      {/* ── Models sync ─────────────────────────────────────────────────────── */}
      {section === 'models' && (
        <ModelsSyncPanel />
      )}

      {/* ── Application updates ─────────────────────────────────────────────── */}
      {section === 'updates' && (
        <AppUpdatePanel />
      )}

      {/* ── General ─────────────────────────────────────────────────────────── */}
      {section === 'general' && (
        <Card className="space-y-4 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label className="mb-1 block">{t.settings.theme}</Label>
              <Select value={local.theme} onChange={(e) => patch({ theme: e.target.value as AppSettings['theme'] })}>
                <option value="system">{t.settings.themeSystem}</option>
                <option value="light">{t.settings.themeLight}</option>
                <option value="dark">{t.settings.themeDark}</option>
              </Select>
            </div>
            <div>
              <Label className="mb-1 block">{t.settings.language}</Label>
              <Select
                value={language}
                onChange={(e) => {
                  setLanguage(e.target.value as 'en' | 'fa');
                }}
              >
                <option value="en">English</option>
                <option value="fa">فارسی</option>
              </Select>
            </div>
            <div>
              <Label className="mb-1 block">{t.settings.defaultGenerationType}</Label>
              <Select
                value={local.defaultGenerationType}
                onChange={(e) => patch({ defaultGenerationType: e.target.value as GenerationType })}
              >
                <option value="text-to-image">{t.create.textToImage}</option>
                <option value="image-to-image">{t.create.imageToImage}</option>
                <option value="text-to-video">{t.create.textToVideo}</option>
                <option value="image-to-video">{t.create.imageToVideo}</option>
              </Select>
            </div>
            <div>
              <Label className="mb-1 block">{t.settings.defaultQuality}</Label>
              <Select value={local.defaultQuality} onChange={(e) => patch({ defaultQuality: e.target.value as AppSettings['defaultQuality'] })}>
                <option value="auto">{t.common.auto}</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="ultra">Ultra</option>
              </Select>
            </div>
          </div>
        </Card>
      )}

      {/* ── API ─────────────────────────────────────────────────────────────── */}
      {section === 'api' && (
        <Card className="space-y-4 p-4">
          <div>
            <Label className="mb-1 block">{t.settings.apiKey}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={t.settings.apiKeyPlaceholder}
                className="min-w-52 flex-1"
                autoComplete="off"
              />
              <Button loading={setKeyMutation.isPending} disabled={apiKeyInput.trim().length < 10} onClick={() => setKeyMutation.mutate()}>
                {t.common.save}
              </Button>
              <Button variant="outline" loading={validateMutation.isPending} onClick={() => validateMutation.mutate()}>
                {t.settings.validate}
              </Button>
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => removeKeyMutation.mutate()}>
                {t.settings.remove}
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">{t.settings.apiKeyHint}</p>
            <div className="mt-2 flex items-center gap-2">
              <Badge
                variant={
                  keyState?.status === 'configured' ? 'success' : keyState?.status === 'invalid' ? 'destructive' : 'secondary'
                }
              >
                {keyState?.status === 'configured'
                  ? t.settings.connected
                  : keyState?.status === 'invalid'
                    ? t.settings.invalidKey
                    : t.settings.notConnected}
              </Badge>
              {keyState?.hint && <span className="font-mono text-xs text-muted-foreground">{keyState.hint}</span>}
            </div>
          </div>
        </Card>
      )}

      {/* ── Storage ─────────────────────────────────────────────────────────── */}
      {section === 'storage' && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="text-xs text-muted-foreground">
            {t.settings.storageLocation}: <code className="rounded bg-muted px-1.5 py-0.5">./media</code> (configurable via{' '}
            <code>MEDIA_STORAGE_PATH</code>)
          </p>
          <p className="text-xs text-muted-foreground">
            {t.settings.storageLocation} (data): <code className="rounded bg-muted px-1.5 py-0.5">./.data</code> (configurable via{' '}
            <code>DATA_DIR</code>)
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => toast.info(t.settings.clearCache, 'No derived cache exists in the default storage adapter.')}
          >
            {t.settings.clearCache}
          </Button>
        </Card>
      )}

      {/* ── Generation ──────────────────────────────────────────────────────── */}
      {section === 'generation' && (
        <Card className="space-y-4 p-4">
          <ToggleRow
            label={t.settings.autoEnhance}
            checked={local.autoEnhancePrompts}
            onChange={(v) => patch({ autoEnhancePrompts: v })}
          />
          <ToggleRow
            label={t.settings.saveAutomatically}
            checked={local.saveGenerationsAutomatically}
            onChange={(v) => patch({ saveGenerationsAutomatically: v })}
          />
          <ToggleRow
            label={t.settings.autoDownload}
            checked={local.autoDownloadCompletedMedia}
            onChange={(v) => patch({ autoDownloadCompletedMedia: v })}
          />
          <ToggleRow
            label={t.settings.autoRetry}
            checked={local.autoRetryTransientFailures}
            onChange={(v) => patch({ autoRetryTransientFailures: v })}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label className="mb-1 block">{t.settings.maxConcurrentJobs}</Label>
              <Input
                type="number"
                min={1}
                max={10}
                value={local.maxConcurrentJobs}
                onChange={(e) => patch({ maxConcurrentJobs: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label className="mb-1 block">{t.settings.pollingInterval} (ms)</Label>
              <Input
                type="number"
                min={2000}
                max={60000}
                step={500}
                value={local.pollingIntervalMs}
                onChange={(e) => patch({ pollingIntervalMs: Number(e.target.value) })}
              />
            </div>
            <div className="sm:col-span-2">
              <Label className="mb-1 block">{t.settings.assistantModel}</Label>
              <Input value={local.assistantModel} onChange={(e) => patch({ assistantModel: e.target.value })} />
            </div>
          </div>
        </Card>
      )}

      {/* ── Privacy ─────────────────────────────────────────────────────────── */}
      {section === 'privacy' && (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await api.clearHistory();
                toast.success(t.settings.clearHistory);
                void queryClient.invalidateQueries({ queryKey: ['history'] });
              }}
            >
              {t.settings.clearHistory}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await api.clearAllMedia();
                toast.success(t.settings.clearMediaMetadata);
                void queryClient.invalidateQueries({ queryKey: ['media'] });
              }}
            >
              {t.settings.clearMediaMetadata}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => removeKeyMutation.mutate()}>
              {t.settings.deleteCredentials}
            </Button>
            {/* Styled anchor (not a <button> inside <a>) — valid HTML and
                keyboard-accessible via native link semantics. */}
            <a
              href="/api/export"
              download
              className="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-md bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary/80"
            >
              Export data (JSON)
            </a>
          </div>
        </Card>
      )}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <Label className="text-sm">{label}</Label>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}

/** Model synchronization panel — manual "Update Models" + auto-sync status. */
function ModelsSyncPanel() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [result, setResult] = useState<string | null>(null);

  const syncMutation = useMutation({
    mutationFn: () => api.syncModels(),
    onSuccess: (data) => {
      setResult(
        `Synced ${data.sync.imageCount} image + ${data.sync.videoCount} video + ${data.sync.chatCount} chat models in ${(data.sync.durationMs / 1000).toFixed(1)}s`,
      );
      toast.success('Models updated');
      void queryClient.invalidateQueries({ queryKey: ['models'] });
    },
    onError: (err) => toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const { data: modelsData } = useQuery({ queryKey: ['models'], queryFn: () => api.getModels() });
  const lastSync = modelsData?.lastSync;

  return (
    <Card className="space-y-4 p-4 text-sm">
      <p className="text-xs text-muted-foreground">
        Model catalogs (image, video, chat) sync from OpenRouter automatically every{' '}
        <code className="rounded bg-muted px-1">MODELS_SYNC_MINUTES</code> (default 15) and on demand below. New or
        removed models, capabilities, parameters, and pricing update without rebuilding the app.
      </p>
      {lastSync && (
        <p className="text-xs text-muted-foreground">
          Last sync: {new Date(lastSync.syncedAt).toLocaleString()} — {lastSync.imageCount} image ·{' '}
          {lastSync.videoCount} video · {lastSync.chatCount} chat
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" loading={syncMutation.isPending} onClick={() => syncMutation.mutate()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Update Models
        </Button>
        {result && <span className="text-xs text-muted-foreground">{result}</span>}
      </div>
    </Card>
  );
}

/** Application update panel — version check + update guidance. */
function AppUpdatePanel() {
  const { data, isLoading } = useQuery({ queryKey: ['app-version'], queryFn: () => api.getAppVersion() });

  return (
    <Card className="space-y-4 p-4 text-sm">
      <p className="text-xs text-muted-foreground">
        Application updates (features, fixes) are separate from model updates. This page checks the configured update
        manifest (<code className="rounded bg-muted px-1">APP_UPDATE_MANIFEST_URL</code>). To apply an update: pull the
        new build and restart (web), or install the new release (desktop). No code is downloaded or executed by this
        check itself.
      </p>
      {isLoading ? (
        <Skeleton className="h-6 w-40" />
      ) : (
        <div className="space-y-2">
          <p>
            Current version: <span className="font-semibold">{data?.currentVersion}</span>
          </p>
          {data?.error && <p className="text-xs text-destructive">{data.error}</p>}
          {data?.updateAvailable ? (
            <div className="flex items-center gap-2">
              <Badge variant="warning">Update available: v{data.latestVersion}</Badge>
              {data.releaseNotesUrl && (
                <a href={data.releaseNotesUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">
                  Release notes →
                </a>
              )}
            </div>
          ) : (
            <Badge variant="success">Up to date</Badge>
          )}
        </div>
      )}
    </Card>
  );
}