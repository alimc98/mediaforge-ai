'use client';

/**
 * Settings — General, API, Storage, Generation, Privacy sections.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RefreshCw,
  Settings as SettingsIcon,
  KeyRound,
  Database,
  SlidersHorizontal,
  ShieldCheck,
  Boxes,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api, ClientApiError, SETTINGS_WRITE_SCOPE } from '@/lib/client/api';
import { getProviderModels, reconcileProviderChanged } from '@/lib/client/provider-models';
import { toast } from '@/stores/toast-store';
import { Dialog } from '@/components/ui/dialog';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  Select,
  Skeleton,
  Switch,
} from '@/components/ui/primitives';
import { DEFAULT_SETTINGS, type AppSettings, type GenerationType } from '@/lib/types';
import type { ProviderSummary } from '@/lib/providers/types';

type Section = 'general' | 'api' | 'models' | 'updates' | 'storage' | 'generation' | 'privacy';

type SettingsQueryData = { settings: AppSettings; mockMode: boolean };
type SwitchSnapshot = {
  previousProviderId: string;
  previousSettings: AppSettings;
  apiKeyInput: string;
  apiKeyProviderId: string;
};
type SettingsWriteVariables = {
  patch: Partial<AppSettings>;
  switchSnapshot?: SwitchSnapshot;
};

function ArvanStorageForm() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['storage'],
    queryFn: () => api.getStorage(),
  });
  const [endpoint, setEndpoint] = useState('');
  const [bucket, setBucket] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const loaded = useRef(false);

  useEffect(() => {
    if (!data || loaded.current) return;
    loaded.current = true;
    setEndpoint((current) => current || data.storage.endpoint);
    setBucket((current) => current || data.storage.bucket);
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      api.saveStorage({
        endpoint: endpoint.trim(),
        bucket: bucket.trim(),
        accessKey: accessKey.trim() || undefined,
        secretKey: secretKey.trim() || undefined,
      }),
    onSuccess: (result) => {
      setAccessKey('');
      setSecretKey('');
      queryClient.setQueryData(['storage'], result);
      toast.success(t.settings.arvanSaved);
    },
    onError: (err) =>
      toast.error(
        t.settings.arvanSaveFailed,
        err instanceof ClientApiError ? err.userMessage : undefined,
      ),
  });

  const status = data?.storage;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{t.settings.arvanTitle}</h3>
        <Badge variant={status?.configured ? 'default' : 'outline'}>
          {status?.configured ? t.settings.arvanConfigured : t.settings.arvanNotConfigured}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">{t.settings.arvanDescription}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <Label htmlFor="arvan-endpoint" className="mb-1 block">
            {t.settings.arvanEndpoint}
          </Label>
          <Input
            id="arvan-endpoint"
            dir="ltr"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://bucket.s3.ir-northwest1.arvanstorage.ir"
          />
        </div>
        <div>
          <Label htmlFor="arvan-bucket" className="mb-1 block">
            {t.settings.arvanBucket}
          </Label>
          <Input
            id="arvan-bucket"
            dir="ltr"
            value={bucket}
            onChange={(e) => setBucket(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="arvan-access" className="mb-1 block">
            {t.settings.arvanAccessKey}
          </Label>
          <Input
            id="arvan-access"
            dir="ltr"
            type="password"
            autoComplete="off"
            value={accessKey}
            onChange={(e) => setAccessKey(e.target.value)}
            placeholder={status?.accessKeyHint ?? ''}
          />
        </div>
        <div>
          <Label htmlFor="arvan-secret" className="mb-1 block">
            {t.settings.arvanSecretKey}
          </Label>
          <Input
            id="arvan-secret"
            dir="ltr"
            type="password"
            autoComplete="off"
            value={secretKey}
            onChange={(e) => setSecretKey(e.target.value)}
            placeholder={status?.secretKeyHint ?? ''}
          />
        </div>
      </div>
      {(status?.accessKeyHint || status?.secretKeyHint) && (
        <p className="text-xs text-muted-foreground">{t.settings.arvanKeySaved}</p>
      )}
      <Button
        size="sm"
        disabled={save.isPending || !endpoint.trim() || !bucket.trim()}
        onClick={() => save.mutate()}
      >
        {t.common.save}
      </Button>
    </Card>
  );
}

export default function SettingsPage() {
  const { t, language, setLanguage } = useI18n();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>('general');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [local, setLocal] = useState<AppSettings | null>(null);
  const [requestedProviderId, setRequestedProviderId] = useState<string | null>(null);
  const providerRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const requestedProviderRef = useRef<string | null>(null);
  const switchSnapshotRef = useRef<SwitchSnapshot | null>(null);
  const apiKeyProviderRef = useRef('');
  const committedSettingsRef = useRef<AppSettings | null>(null);
  const committedApiKeyInputRef = useRef('');
  const committedApiKeyProviderRef = useRef('');

  const [customName, setCustomName] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [editingCustomProviderId, setEditingCustomProviderId] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState<string | null>(null);
  const [customFormOpen, setCustomFormOpen] = useState(false);

  const { data: settingsData, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
  });
  const { data: providersData } = useQuery({
    queryKey: ['providers'],
    queryFn: () => api.getProviders(),
  });
  const configuredProviderId = local?.activeProviderId ?? settingsData?.settings.activeProviderId;
  const displayedProviderId = requestedProviderId ?? configuredProviderId;
  const activeProvider = providersData?.providers.find(
    (provider) => provider.id === displayedProviderId,
  );
  const activeProviderId = activeProvider?.id;
  const switchPending = requestedProviderId !== null;
  const { data: keyData } = useQuery({
    queryKey: ['apikey', activeProviderId],
    queryFn: () => api.getApiKeyState(activeProviderId!),
    enabled: Boolean(activeProviderId),
  });

  useEffect(() => {
    if (!settingsData?.settings || requestedProviderRef.current) return;
    committedSettingsRef.current = settingsData.settings;
    setLocal(settingsData.settings);
    if (!apiKeyProviderRef.current) {
      apiKeyProviderRef.current = settingsData.settings.activeProviderId;
      committedApiKeyProviderRef.current = settingsData.settings.activeProviderId;
    }
  }, [settingsData]);

  const updateSettingsCache = (settings: AppSettings) => {
    queryClient.setQueryData<SettingsQueryData>(['settings'], (current) => ({
      ...current,
      mockMode: current?.mockMode ?? false,
      settings,
    }));
  };

  const patchMutation = useMutation({
    scope: { id: SETTINGS_WRITE_SCOPE },
    mutationFn: ({ patch }: SettingsWriteVariables) => api.patchSettings(patch),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['settings'] });
    },
    onSuccess: (data, variables) => {
      const previousCommitted = committedSettingsRef.current;
      committedSettingsRef.current = data.settings;
      updateSettingsCache(data.settings);
      setLocal(data.settings);

      if (
        previousCommitted &&
        previousCommitted.activeProviderId !== data.settings.activeProviderId
      ) {
        committedApiKeyInputRef.current = '';
        committedApiKeyProviderRef.current = data.settings.activeProviderId;
        setApiKeyInput('');
        apiKeyProviderRef.current = data.settings.activeProviderId;
      }

      if (variables.switchSnapshot) {
        const snapshot = variables.switchSnapshot;
        if (requestedProviderRef.current === data.settings.activeProviderId) {
          requestedProviderRef.current = null;
          switchSnapshotRef.current = null;
          setRequestedProviderId(null);
          if (data.settings.activeProviderId === snapshot.previousProviderId) {
            setApiKeyInput(snapshot.apiKeyInput);
            apiKeyProviderRef.current = snapshot.apiKeyProviderId;
            committedApiKeyInputRef.current = snapshot.apiKeyInput;
            committedApiKeyProviderRef.current = snapshot.apiKeyProviderId;
          }
        }
        void queryClient.invalidateQueries({ queryKey: ['providers'] });
        void queryClient.invalidateQueries({ queryKey: ['apikey'] });
        void queryClient.invalidateQueries({ queryKey: ['models'] });
        void queryClient.invalidateQueries({ queryKey: ['capabilities'] });
      }
      toast.success(t.settings.saved);
    },
    onError: (error, variables) => {
      const snapshot = variables.switchSnapshot;
      if (snapshot && requestedProviderRef.current === variables.patch.activeProviderId) {
        const rollbackSettings = committedSettingsRef.current ?? snapshot.previousSettings;
        requestedProviderRef.current = null;
        switchSnapshotRef.current = null;
        setRequestedProviderId(null);
        updateSettingsCache(rollbackSettings);
        setLocal(rollbackSettings);
        setApiKeyInput(committedApiKeyInputRef.current);
        apiKeyProviderRef.current =
          committedApiKeyProviderRef.current || rollbackSettings.activeProviderId;
        const previousIndex = builtInProviders.findIndex(
          (provider) => provider.id === rollbackSettings.activeProviderId,
        );
        providerRadioRefs.current[previousIndex]?.focus();
      }
      toast.error(t.errors.title, error instanceof ClientApiError ? error.userMessage : undefined);
    },
  });

  const invalidateKeyState = (providerId: string) => {
    void queryClient.invalidateQueries({ queryKey: ['apikey', providerId], exact: true });
    void queryClient.invalidateQueries({ queryKey: ['providers'] });
  };

  const setKeyMutation = useMutation({
    mutationFn: ({ providerId, apiKey }: { providerId: string; apiKey: string }) =>
      api.setApiKey(providerId, apiKey),
    onSuccess: (_data, variables) => {
      toast.success(t.settings.keySaved);
      if (apiKeyProviderRef.current === variables.providerId) {
        setApiKeyInput('');
        apiKeyProviderRef.current = variables.providerId;
        committedApiKeyInputRef.current = '';
        committedApiKeyProviderRef.current = variables.providerId;
      }
      invalidateKeyState(variables.providerId);
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const validateMutation = useMutation({
    mutationFn: (providerId: string) => api.validateApiKey(providerId),
    onSuccess: (result, providerId) => {
      if (result.valid) toast.success(t.settings.keyValidated);
      else toast.error(t.settings.invalidKey);
      invalidateKeyState(providerId);
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const removeKeyMutation = useMutation({
    mutationFn: (providerId: string) => api.removeApiKey(providerId),
    onSuccess: (_data, providerId) => {
      toast.success(t.settings.keyRemoved);
      invalidateKeyState(providerId);
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const invalidateProviderQueries = () => {
    for (const key of [
      ['providers'],
      ['settings'],
      ['apikey'],
      ['models'],
      ['capabilities'],
      ['endpoints'],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const createCustomProviderMutation = useMutation({
    mutationFn: (input: { name: string; baseUrl: string }) => api.createCustomProvider(input),
    onSuccess: () => {
      toast.success(t.providers.customCreated);
      invalidateProviderQueries();
      setCustomName('');
      setCustomBaseUrl('');
      setCustomFormOpen(false);
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const updateCustomProviderMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; baseUrl?: string } }) =>
      api.updateCustomProvider(id, patch),
    onSuccess: () => {
      toast.success(t.providers.customUpdated);
      invalidateProviderQueries();
      setEditingCustomProviderId(null);
      setCustomName('');
      setCustomBaseUrl('');
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const deleteCustomProviderMutation = useMutation({
    mutationFn: (id: string) => api.deleteCustomProvider(id),
    onSuccess: () => {
      toast.success(t.providers.customDeleted);
      invalidateProviderQueries();
      setDeleteConfirmOpen(null);
      setEditingCustomProviderId(null);
      setCustomName('');
      setCustomBaseUrl('');
    },
    onError: (err) =>
      toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined),
  });

  const patch = (p: Partial<AppSettings>) => patchMutation.mutate({ patch: p });
  const providers = providersData?.providers ?? [];
  const builtInProviders = providers.filter((provider) => provider.builtIn);
  const builtInIsActive = builtInProviders.some((provider) => provider.id === activeProviderId);
  const customProviders = providers.filter((provider) => !provider.builtIn);
  const selectProvider = (providerId: string) => {
    if (!local || providerId === displayedProviderId) return;
    if (!requestedProviderRef.current) {
      switchSnapshotRef.current = {
        previousProviderId: local.activeProviderId,
        previousSettings: local,
        apiKeyInput,
        apiKeyProviderId: apiKeyProviderRef.current || local.activeProviderId,
      };
    }
    requestedProviderRef.current = providerId;
    setRequestedProviderId(providerId);
    patchMutation.mutate({
      patch: { activeProviderId: providerId },
      switchSnapshot: switchSnapshotRef.current ?? undefined,
    });
  };
  const handleProviderKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % builtInProviders.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + builtInProviders.length) % builtInProviders.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = builtInProviders.length - 1;
    }
    if (nextIndex === undefined) return;
    const nextProvider = builtInProviders[nextIndex];
    if (!nextProvider) return;
    event.preventDefault();
    providerRadioRefs.current[nextIndex]?.focus();
    selectProvider(nextProvider.id);
  };

  const sections: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: t.settings.general, icon: <SettingsIcon className="h-4 w-4" /> },
    { id: 'api', label: t.settings.api, icon: <KeyRound className="h-4 w-4" /> },
    { id: 'models', label: 'Models', icon: <Boxes className="h-4 w-4" /> },
    { id: 'updates', label: 'Updates', icon: <RefreshCw className="h-4 w-4" /> },
    { id: 'storage', label: t.settings.storage, icon: <Database className="h-4 w-4" /> },
    {
      id: 'generation',
      label: t.settings.generation,
      icon: <SlidersHorizontal className="h-4 w-4" />,
    },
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

  const keyState = keyData?.state ?? activeProvider?.keyState;
  const providerAssistantModel =
    local.providerPreferences[
      displayedProviderId ?? local.activeProviderId
    ]?.assistantModel?.trim();
  const assistantModel =
    providerAssistantModel ||
    (displayedProviderId === 'openrouter'
      ? local.assistantModel || DEFAULT_SETTINGS.assistantModel
      : '');

  // Section ids must match the Section union type; the "models" and "updates"
  // sections are independent feature panels (model sync / app updates).

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">{t.settings.title}</h1>
      {(keyData?.mockMode ?? providersData?.mockMode) && (
        <Badge variant="warning">{t.settings.mockModeActive}</Badge>
      )}

      <div className="flex flex-wrap gap-1.5">
        {sections.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={cn(
              'flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition-colors',
              section === s.id
                ? 'border-primary/60 bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent/40',
            )}
          >
            {s.icon}
            {s.label}
          </button>
        ))}
      </div>

      {/* ── Models sync ─────────────────────────────────────────────────────── */}
      {section === 'models' && <ModelsSyncPanel />}

      {/* ── Application updates ─────────────────────────────────────────────── */}
      {section === 'updates' && <AppUpdatePanel />}

      {/* ── General ─────────────────────────────────────────────────────────── */}
      {section === 'general' && (
        <Card className="space-y-4 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label className="mb-1 block">{t.settings.theme}</Label>
              <Select
                value={local.theme}
                onChange={(e) => patch({ theme: e.target.value as AppSettings['theme'] })}
              >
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
                  const nextLanguage = e.target.value as 'en' | 'fa';
                  setLanguage(nextLanguage);
                  patch({ language: nextLanguage });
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
              <Select
                value={local.defaultQuality}
                onChange={(e) =>
                  patch({ defaultQuality: e.target.value as AppSettings['defaultQuality'] })
                }
              >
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
        <Card className="space-y-5 p-4">
          <div>
            <h2 id="providers-title" className="text-sm font-semibold">
              {t.providers.title}
            </h2>
            <p id="providers-description" className="mt-1 text-xs text-muted-foreground">
              {t.providers.description}
            </p>
          </div>

          {builtInProviders.length > 0 ? (
            <div
              role="radiogroup"
              aria-labelledby="providers-title"
              aria-describedby="providers-description"
              className="grid gap-2 md:grid-cols-2"
            >
              {builtInProviders.map((provider, index) => {
                const isActive = provider.id === activeProviderId;
                const statusLabel =
                  provider.keyState.status === 'configured'
                    ? t.settings.connected
                    : provider.keyState.status === 'invalid'
                      ? t.settings.invalidKey
                      : t.settings.notConnected;
                return (
                  <button
                    key={provider.id}
                    ref={(node) => {
                      providerRadioRefs.current[index] = node;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    tabIndex={isActive || (!builtInIsActive && index === 0) ? 0 : -1}
                    title={isActive ? t.providers.active : t.providers.switch}
                    onClick={() => selectProvider(provider.id)}
                    onKeyDown={(event) => handleProviderKeyDown(event, index)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      isActive ? 'border-primary bg-accent' : 'border-border hover:bg-accent/40',
                    )}
                  >
                    <span className="flex h-10 w-32 shrink-0 items-center justify-center rounded-md bg-foreground px-2 dark:bg-background">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={provider.logo} alt="" className="h-8 w-28 object-contain" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{provider.name}</span>
                        {isActive && <Badge variant="outline">{t.providers.active}</Badge>}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground" dir="ltr">
                        <span className="sr-only">{t.providers.baseUrl}: </span>
                        {provider.baseUrl}
                      </span>
                      {provider.keyState.hint && (
                        <span
                          className="block truncate font-mono text-[11px] text-muted-foreground"
                          dir="ltr"
                        >
                          {provider.keyState.hint}
                        </span>
                      )}
                    </span>
                    <Badge
                      variant={
                        provider.keyState.status === 'configured'
                          ? 'success'
                          : provider.keyState.status === 'invalid'
                            ? 'destructive'
                            : 'secondary'
                      }
                      className="shrink-0"
                    >
                      {statusLabel}
                    </Badge>
                  </button>
                );
              })}
            </div>
          ) : (
            <Skeleton className="h-20 w-full" />
          )}

          <CustomProviderSection
            providers={providers}
            customProviders={customProviders}
            customFormOpen={customFormOpen}
            setCustomFormOpen={setCustomFormOpen}
            onActivateProvider={selectProvider}
            customName={customName}
            setCustomName={setCustomName}
            customBaseUrl={customBaseUrl}
            setCustomBaseUrl={setCustomBaseUrl}
            editingCustomProviderId={editingCustomProviderId}
            setEditingCustomProviderId={setEditingCustomProviderId}
            deleteConfirmOpen={deleteConfirmOpen}
            setDeleteConfirmOpen={setDeleteConfirmOpen}
            createCustomProviderMutation={createCustomProviderMutation}
            updateCustomProviderMutation={updateCustomProviderMutation}
            deleteCustomProviderMutation={deleteCustomProviderMutation}
            switchPending={switchPending}
          />

          {activeProvider && (
            <div className="space-y-2 border-t border-border pt-4">
              <Label htmlFor="provider-api-key" className="mb-1 block">
                {t.settings.apiKey}
              </Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="provider-api-key"
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => {
                    apiKeyProviderRef.current = displayedProviderId ?? '';
                    committedApiKeyProviderRef.current = displayedProviderId ?? '';
                    committedApiKeyInputRef.current = e.target.value;
                    setApiKeyInput(e.target.value);
                  }}
                  placeholder={t.settings.apiKeyPlaceholder}
                  aria-describedby="provider-api-key-hint"
                  className="min-w-52 flex-1"
                  autoComplete="off"
                  disabled={switchPending}
                />
                <Button
                  loading={setKeyMutation.isPending}
                  disabled={switchPending || !activeProviderId || apiKeyInput.trim().length < 10}
                  onClick={() => {
                    if (activeProviderId) {
                      setKeyMutation.mutate({
                        providerId: activeProviderId,
                        apiKey: apiKeyInput,
                      });
                    }
                  }}
                >
                  {t.common.save}
                </Button>
                <Button
                  variant="outline"
                  loading={validateMutation.isPending}
                  disabled={switchPending || !activeProviderId}
                  onClick={() => activeProviderId && validateMutation.mutate(activeProviderId)}
                >
                  {t.settings.validate}
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={switchPending || !activeProviderId}
                  onClick={() => activeProviderId && removeKeyMutation.mutate(activeProviderId)}
                >
                  {t.settings.remove}
                </Button>
              </div>
              <p id="provider-api-key-hint" className="text-xs text-muted-foreground">
                {t.settings.apiKeyHint}
              </p>
              <div className="flex items-center gap-2">
                <Badge
                  variant={
                    keyState?.status === 'configured'
                      ? 'success'
                      : keyState?.status === 'invalid'
                        ? 'destructive'
                        : 'secondary'
                  }
                >
                  {keyState?.status === 'configured'
                    ? t.settings.connected
                    : keyState?.status === 'invalid'
                      ? t.settings.invalidKey
                      : t.settings.notConnected}
                </Badge>
                {keyState?.hint && (
                  <span className="font-mono text-xs text-muted-foreground">{keyState.hint}</span>
                )}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* ── Storage ─────────────────────────────────────────────────────────── */}
      {section === 'storage' && (
        <Card className="space-y-3 p-4 text-sm">
          <p className="text-xs text-muted-foreground">
            {t.settings.storageLocation}:{' '}
            <code className="rounded bg-muted px-1.5 py-0.5">./media</code> (configurable via{' '}
            <code>MEDIA_STORAGE_PATH</code>)
          </p>
          <p className="text-xs text-muted-foreground">
            {t.settings.storageLocation} (data):{' '}
            <code className="rounded bg-muted px-1.5 py-0.5">./.data</code> (configurable via{' '}
            <code>DATA_DIR</code>)
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              toast.info(
                t.settings.clearCache,
                'No derived cache exists in the default storage adapter.',
              )
            }
          >
            {t.settings.clearCache}
          </Button>
          <ArvanStorageForm />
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
              <Input
                aria-label={t.settings.assistantModel}
                value={assistantModel}
                placeholder={t.providers.assistantModelPlaceholder}
                disabled={switchPending}
                onChange={(e) => {
                  if (!displayedProviderId) return;
                  patch({
                    providerPreferences: {
                      [displayedProviderId]: {
                        assistantModel: e.target.value,
                      },
                    },
                  });
                }}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t.providers.assistantModelHelp}
              </p>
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
            <Button
              variant="destructive"
              size="sm"
              disabled={switchPending || !activeProviderId}
              onClick={() => activeProviderId && removeKeyMutation.mutate(activeProviderId)}
            >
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
  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
  });
  const activeProviderId = settingsData?.settings.activeProviderId;

  const syncMutation = useMutation({
    mutationFn: (providerId: string) => api.syncModels(providerId),
    onSuccess: (data) => {
      setResult(
        `Synced ${data.sync.imageCount} image + ${data.sync.videoCount} video + ${data.sync.chatCount} chat models in ${(data.sync.durationMs / 1000).toFixed(1)}s`,
      );
      toast.success(t.settings.modelsUpdated);
      void queryClient.invalidateQueries({ queryKey: ['models', data.providerId], exact: true });
    },
    onError: (err) => {
      if (!reconcileProviderChanged(queryClient, err, t.errors.title)) {
        toast.error(t.errors.title, err instanceof ClientApiError ? err.userMessage : undefined);
      }
    },
  });

  const { data: modelsData } = useQuery({
    queryKey: ['models', activeProviderId],
    queryFn: () => getProviderModels(queryClient, activeProviderId!, t.errors.title),
    enabled: Boolean(activeProviderId),
  });
  const lastSync = modelsData?.lastSync;

  return (
    <Card className="space-y-4 p-4 text-sm">
      <p className="text-xs text-muted-foreground">{t.settings.modelsSyncDescription}</p>
      {lastSync && (
        <p className="text-xs text-muted-foreground">
          {t.settings.lastSync}: {new Date(lastSync.syncedAt).toLocaleString()} —{' '}
          {lastSync.imageCount} {t.models.filterImage} · {lastSync.videoCount} {t.common.videos} ·{' '}
          {lastSync.chatCount} chat
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          loading={syncMutation.isPending}
          disabled={!activeProviderId}
          onClick={() => activeProviderId && syncMutation.mutate(activeProviderId)}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t.settings.updateModels}
        </Button>
        {result && <span className="text-xs text-muted-foreground">{result}</span>}
      </div>
    </Card>
  );
}

/** Application update panel — version check + update guidance. */
function AppUpdatePanel() {
  const { data, isLoading } = useQuery({
    queryKey: ['app-version'],
    queryFn: () => api.getAppVersion(),
  });

  return (
    <Card className="space-y-4 p-4 text-sm">
      <p className="text-xs text-muted-foreground">
        Application updates (features, fixes) are separate from model updates. This page checks the
        configured update manifest (
        <code className="rounded bg-muted px-1">APP_UPDATE_MANIFEST_URL</code>). To apply an update:
        pull the new build and restart (web), or install the new release (desktop). No code is
        downloaded or executed by this check itself.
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
                <a
                  href={data.releaseNotesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-primary hover:underline"
                >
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

interface CustomProviderSectionProps {
  providers: ProviderSummary[];
  customProviders: ProviderSummary[];
  customFormOpen: boolean;
  setCustomFormOpen: (v: boolean) => void;
  onActivateProvider: (providerId: string) => void;
  customName: string;
  setCustomName: (v: string) => void;
  customBaseUrl: string;
  setCustomBaseUrl: (v: string) => void;
  editingCustomProviderId: string | null;
  setEditingCustomProviderId: (v: string | null) => void;
  deleteConfirmOpen: string | null;
  setDeleteConfirmOpen: (v: string | null) => void;
  createCustomProviderMutation: CustomMutationLike<{ name: string; baseUrl: string }>;
  updateCustomProviderMutation: CustomMutationLike<{
    id: string;
    patch: { name?: string; baseUrl?: string };
  }>;
  deleteCustomProviderMutation: CustomMutationLike<string>;
  switchPending: boolean;
}

interface CustomMutationLike<TVariables> {
  isPending: boolean;
  mutate: (variables: TVariables) => void;
}

function CustomProviderSection({
  providers,
  customProviders,
  customFormOpen,
  setCustomFormOpen,
  onActivateProvider,
  customName,
  setCustomName,
  customBaseUrl,
  setCustomBaseUrl,
  editingCustomProviderId,
  setEditingCustomProviderId,
  deleteConfirmOpen,
  setDeleteConfirmOpen,
  createCustomProviderMutation,
  updateCustomProviderMutation,
  deleteCustomProviderMutation,
  switchPending,
}: CustomProviderSectionProps) {
  const { t } = useI18n();
  const formOpen = customFormOpen;
  const setFormOpen = setCustomFormOpen;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customBaseUrl.trim()) return;
    createCustomProviderMutation.mutate({
      name: customName.trim(),
      baseUrl: customBaseUrl.trim(),
    });
  };

  const handleUpdateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomProviderId) return;
    const provider = providers.find((p) => p.id === editingCustomProviderId);
    if (!provider) return;
    const patch: { name?: string; baseUrl?: string } = {};
    if (customName.trim() !== provider.name) patch.name = customName.trim();
    if (customBaseUrl.trim() !== provider.baseUrl) patch.baseUrl = customBaseUrl.trim();
    if (Object.keys(patch).length === 0) return;
    updateCustomProviderMutation.mutate({ id: editingCustomProviderId, patch });
  };

  const handleEditClick = (provider: ProviderSummary) => {
    setEditingCustomProviderId(provider.id);
    setCustomName(provider.name);
    setCustomBaseUrl(provider.baseUrl);
  };

  const handleCancelEdit = () => {
    setEditingCustomProviderId(null);
    setFormOpen(false);
    setCustomName('');
    setCustomBaseUrl('');
  };

  const formVisible = formOpen || editingCustomProviderId !== null;

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t.providers.custom}</h3>
          <p className="text-xs text-muted-foreground">{t.providers.customUrlHelp}</p>
        </div>
        {!formVisible && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFormOpen(true)}
            disabled={switchPending}
          >
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            {t.providers.addCustom}
          </Button>
        )}
      </div>

      {formVisible && (
        <form
          onSubmit={editingCustomProviderId ? handleUpdateSubmit : handleCreateSubmit}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="custom-provider-name" className="mb-1 block">
                {t.providers.customName}
              </Label>
              <Input
                id="custom-provider-name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={t.providers.customNamePlaceholder}
                disabled={
                  switchPending ||
                  createCustomProviderMutation.isPending ||
                  updateCustomProviderMutation.isPending
                }
              />
            </div>
            <div>
              <Label htmlFor="custom-provider-base-url" className="mb-1 block">
                {t.providers.customBaseUrl}
              </Label>
              <Input
                id="custom-provider-base-url"
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={t.providers.customBaseUrlPlaceholder}
                disabled={
                  switchPending ||
                  createCustomProviderMutation.isPending ||
                  updateCustomProviderMutation.isPending
                }
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {editingCustomProviderId ? (
              <>
                <Button type="submit" loading={updateCustomProviderMutation.isPending}>
                  {t.providers.saveCustom}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCancelEdit}
                  disabled={updateCustomProviderMutation.isPending}
                >
                  {t.providers.cancel}
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" loading={createCustomProviderMutation.isPending}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  {t.providers.addCustom}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setFormOpen(false);
                    setCustomName('');
                    setCustomBaseUrl('');
                  }}
                  disabled={createCustomProviderMutation.isPending}
                >
                  {t.providers.cancel}
                </Button>
              </>
            )}
          </div>
        </form>
      )}

      {customProviders.length > 0 && (
        <div className="space-y-2">
          {customProviders.map((provider) => (
            <div
              key={provider.id}
              data-custom-provider-card
              className="flex items-center gap-3 rounded-lg border p-2"
            >
              <span className="flex h-8 w-24 shrink-0 items-center justify-center rounded-md bg-foreground px-2 dark:bg-background">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={provider.logo} alt="" className="h-6 w-20 object-contain" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="truncate font-medium">{provider.name}</span>
                <span className="block truncate text-xs text-muted-foreground" dir="ltr">
                  <span className="sr-only">{t.providers.baseUrl}: </span>
                  {provider.baseUrl}
                </span>
              </span>
              <div className="flex items-center gap-2">
                {provider.active ? (
                  <Badge variant="outline">{t.providers.active}</Badge>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onActivateProvider(provider.id)}
                    disabled={switchPending}
                    data-testid={`activate-custom-${provider.id}`}
                  >
                    {t.providers.switch}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => handleEditClick(provider)}
                  disabled={switchPending || editingCustomProviderId === provider.id}
                  aria-label={t.providers.editCustom}
                  data-testid={`edit-custom-${provider.id}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDeleteConfirmOpen(provider.id)}
                  disabled={
                    provider.active || switchPending || deleteCustomProviderMutation.isPending
                  }
                  aria-label={t.providers.deleteCustom}
                  data-testid={`delete-custom-${provider.id}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
                {provider.active && (
                  <span className="text-xs text-muted-foreground">
                    {t.providers.deleteCustomBlocked}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={deleteConfirmOpen !== null}
        onClose={() => setDeleteConfirmOpen(null)}
        title={t.providers.deleteCustom}
      >
        <div className="space-y-3">
          <p className="text-sm">
            {t.providers.confirmDeleteCustom.replace(
              '{name}',
              providers.find((p) => p.id === deleteConfirmOpen)?.name ?? '',
            )}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteConfirmOpen(null)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="destructive"
              loading={deleteCustomProviderMutation.isPending}
              onClick={() =>
                deleteConfirmOpen && deleteCustomProviderMutation.mutate(deleteConfirmOpen)
              }
            >
              {t.common.delete}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
