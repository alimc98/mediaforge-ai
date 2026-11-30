'use client';

/**
 * Create page — three-panel responsive studio:
 *  LEFT: generation controls (type, model, prompt, settings)
 *  CENTER: prompt editor + result preview
 *  RIGHT: output / status
 *
 * Every control is enabled/disabled by the selected model's live capabilities.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Image as ImageIcon,
  ImagePlus,
  Video,
  Sparkles,
  Settings2,
  ChevronDown,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { cn, formatCost } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api, ClientApiError, SETTINGS_WRITE_SCOPE } from '@/lib/client/api';
import { getProviderModels } from '@/lib/client/provider-models';
import { toast } from '@/stores/toast-store';
import { useUiStore } from '@/stores/ui-store';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  Skeleton,
  Switch,
  Badge,
} from '@/components/ui/primitives';
import { ModelSelector, ModelCapabilitySummary } from '@/components/create/model-selector';
import { PromptEditor } from '@/components/create/prompt-editor';
import {
  ImageUpload,
  MultiImageUpload,
  type UploadedImage,
} from '@/components/create/image-upload';
import { DynamicParams } from '@/components/create/dynamic-params';
import { estimateImageCost, estimateVideoCost } from '@/lib/pricing';
import { defaultParamValues, mapImageParams, buildParamLabelResolver } from '@/lib/params';
import type { AppSettings, GenerationType, ModelCapabilities } from '@/lib/types';

type PreferenceField = 'defaultImageModel' | 'defaultVideoModel';
type PreferenceWriteVariables = {
  providerId: string;
  field: PreferenceField;
  modelId: string;
  requestId: number;
};

const TYPE_ICONS: Record<GenerationType, React.ReactNode> = {
  'text-to-image': <ImageIcon className="h-4 w-4" />,
  'image-to-image': <ImagePlus className="h-4 w-4" />,
  'text-to-video': <Video className="h-4 w-4" />,
  'image-to-video': <Sparkles className="h-4 w-4" />,
};

function CreatePageInner() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const lastSavedPreference = useRef<string | undefined>(undefined);
  const latestPreferenceRequest = useRef(0);
  const latestAppliedPreferenceRequest = useRef(0);
  const preferenceRequestSequence = useRef(0);
  const pendingPreferences = useRef(new Map<string, number>());
  const [preferenceRetryVersion, setPreferenceRetryVersion] = useState(0);
  const online = useUiStore((s) => s.online);

  /** i18n-aware label resolver for capability descriptors. */
  const paramLabelFor = useMemo(() => buildParamLabelResolver(t), [t]);

  // ── Data ──────────────────────────────────────────────────────────────────
  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
  });
  const providerId = settingsData?.settings.activeProviderId;
  const { data: modelsData, isLoading: modelsLoading } = useQuery({
    queryKey: ['models', providerId],
    queryFn: () => getProviderModels(queryClient, providerId!, t.errors.title),
    enabled: Boolean(providerId),
    staleTime: 5 * 60_000,
  });
  const { data: keyData } = useQuery({
    queryKey: ['apikey', providerId],
    queryFn: () => api.getApiKeyState(providerId!),
    enabled: Boolean(providerId),
  });

  const apiKeyOk = keyData?.state.status === 'configured' || keyData?.mockMode === true;

  const preferenceMutation = useMutation({
    scope: { id: SETTINGS_WRITE_SCOPE },
    mutationFn: ({ providerId, field, modelId }: PreferenceWriteVariables) =>
      api.patchSettings({
        providerPreferences: {
          [providerId]: {
            [field]: modelId,
          },
        },
      }),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['settings'] });
    },
    onSuccess: (data, variables) => {
      const selectionKey = `${variables.providerId}:${variables.field}:${variables.modelId}`;
      if (pendingPreferences.current.get(selectionKey) === variables.requestId) {
        pendingPreferences.current.delete(selectionKey);
      }
      // Scoped writes normally complete in request order. The request-id guard
      // also prevents a late older response from replacing newer Settings data.
      if (variables.requestId < latestAppliedPreferenceRequest.current) return;
      latestAppliedPreferenceRequest.current = variables.requestId;
      lastSavedPreference.current = selectionKey;
      queryClient.setQueryData<{ settings: AppSettings; mockMode: boolean }>(
        ['settings'],
        (current) => ({
          ...current,
          mockMode: current?.mockMode ?? false,
          settings: data.settings,
        }),
      );
    },
    onError: (error, variables) => {
      const selectionKey = `${variables.providerId}:${variables.field}:${variables.modelId}`;
      if (pendingPreferences.current.get(selectionKey) === variables.requestId) {
        pendingPreferences.current.delete(selectionKey);
      }
      if (variables.requestId === latestPreferenceRequest.current) {
        lastSavedPreference.current = undefined;
      }
      toast.error(
        t.toasts.generationFailed,
        error instanceof ClientApiError ? error.userMessage : undefined,
      );
    },
  });

  // ── State ─────────────────────────────────────────────────────────────────
  const [type, setType] = useState<GenerationType>(
    (searchParams.get('type') as GenerationType) ??
      settingsData?.settings.defaultGenerationType ??
      'text-to-image',
  );
  const [modelSelection, setModelSelection] = useState<{ providerId?: string; modelId?: string }>({
    modelId: searchParams.get('model') ?? undefined,
  });
  // A selection belongs to one provider. Deriving the active value prevents a
  // previous provider's model from rendering or being persisted after a switch.
  const modelId =
    modelSelection.providerId === providerId || (!modelSelection.providerId && providerId)
      ? modelSelection.modelId
      : undefined;
  const setModelId = (id: string | undefined) => {
    if (!providerId) return;
    const field: PreferenceField =
      type === 'text-to-image' || type === 'image-to-image'
        ? 'defaultImageModel'
        : 'defaultVideoModel';
    if (id === modelId && lastSavedPreference.current !== `${providerId}:${field}:${id}`) {
      setPreferenceRetryVersion((version) => version + 1);
    }
    setModelSelection({ providerId, modelId: id });
  };
  const [prompt, setPrompt] = useState(searchParams.get('prompt') ?? '');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('auto');
  const [resolution, setResolution] = useState('auto');
  const [quality, setQuality] = useState('auto');
  const [outputs, setOutputs] = useState(1);
  const [seedMode, setSeedMode] = useState<'random' | 'custom'>('random');
  const [seed, setSeed] = useState('');
  const [duration, setDuration] = useState<number | ''>('');
  const [size, setSize] = useState('');
  const [fps, setFps] = useState('');
  const [audio, setAudio] = useState(false);
  const [referenceImages, setReferenceImages] = useState<UploadedImage[]>([]);
  const [firstFrame, setFirstFrame] = useState<UploadedImage | null>(null);
  const [lastFrame, setLastFrame] = useState<UploadedImage | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedJson, setAdvancedJson] = useState('');
  const [advancedValid, setAdvancedValid] = useState(true);
  const [paramValues, setParamValues] = useState<Record<string, unknown>>({});
  const [resultMedia, setResultMedia] = useState<Array<{ url: string; kind: string }>>([]);
  const [jobStatus, setJobStatus] = useState<string | null>(null);

  const caps = useMemo<ModelCapabilities | undefined>(
    () => modelsData?.capabilities.find((m) => m.id === modelId),
    [modelsData, modelId],
  );

  // Restore the active provider's capable preference (or first capable model)
  // whenever the generation type or active provider changes.
  useEffect(() => {
    if (!providerId || !modelsData) return;
    const capable = modelsData.capabilities.filter((m) =>
      m.supportedGenerationTypes.includes(type),
    );
    const preferred =
      type === 'text-to-image' || type === 'image-to-image'
        ? settingsData?.settings.providerPreferences[providerId]?.defaultImageModel
        : settingsData?.settings.providerPreferences[providerId]?.defaultVideoModel;
    const providerChanged =
      modelSelection.providerId !== undefined && modelSelection.providerId !== providerId;

    if (providerChanged) {
      setModelSelection({
        providerId,
        modelId: capable.find((m) => m.id === preferred)?.id ?? capable[0]?.id,
      });
      return;
    }
    if (!modelId || !capable.some((m) => m.id === modelId)) {
      setModelSelection({
        providerId,
        modelId: capable.find((m) => m.id === preferred)?.id ?? capable[0]?.id,
      });
    } else if (modelSelection.providerId !== providerId) {
      // Adopt a valid model supplied by the Models page on initial load.
      setModelSelection({ providerId, modelId });
    }
  }, [
    modelsData,
    type,
    providerId,
    settingsData?.settings.providerPreferences,
    modelId,
    modelSelection.providerId,
  ]);

  // Persist only selections that exist in the active provider's catalog and
  // support the current generation type. Provider/field/model are captured in
  // mutation variables so queued writes never depend on a later render.
  useEffect(() => {
    if (!providerId || !modelId || !modelsData) return;
    const selectedCapability = modelsData.capabilities.find((m) => m.id === modelId);
    if (!selectedCapability?.supportedGenerationTypes.includes(type)) return;
    const preferenceKey: PreferenceField =
      type === 'text-to-image' || type === 'image-to-image'
        ? 'defaultImageModel'
        : 'defaultVideoModel';
    const selectionKey = `${providerId}:${preferenceKey}:${modelId}`;
    const currentPreferences = settingsData?.settings.providerPreferences[providerId];
    if (currentPreferences?.[preferenceKey] === modelId) {
      lastSavedPreference.current = selectionKey;
      return;
    }
    if (
      lastSavedPreference.current === selectionKey ||
      pendingPreferences.current.has(selectionKey)
    ) {
      return;
    }

    const requestId = ++preferenceRequestSequence.current;
    latestPreferenceRequest.current = requestId;
    pendingPreferences.current.set(selectionKey, requestId);
    preferenceMutation.mutate({ providerId, field: preferenceKey, modelId, requestId });
  }, [
    modelId,
    providerId,
    modelsData,
    settingsData?.settings.providerPreferences,
    type,
    preferenceRetryVersion,
    queryClient,
    t,
  ]);

  // Reset unsupported settings when model changes
  useEffect(() => {
    if (!caps) return;
    if (
      caps.supportedAspectRatios.length > 0 &&
      aspectRatio !== 'auto' &&
      !caps.supportedAspectRatios.includes(aspectRatio)
    ) {
      setAspectRatio('auto');
    }
    if (
      caps.supportedResolutions.length > 0 &&
      resolution !== 'auto' &&
      !caps.supportedResolutions.includes(resolution)
    ) {
      setResolution('auto');
    }
    if (
      duration !== '' &&
      caps.supportedDurations.length > 0 &&
      !caps.supportedDurations.includes(duration)
    ) {
      setDuration('');
    }
    if (size && caps.supportedSizes.length > 0 && !caps.supportedSizes.includes(size)) {
      setSize('');
    }
    // Re-initialize descriptor-driven parameter values on model change.
    setParamValues(defaultParamValues(caps.parameters));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caps?.id]);

  // Ctrl+Enter generate, Ctrl+/ focus prompt
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('mf-generate-btn')?.click();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        promptRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const isVideo = type === 'text-to-video' || type === 'image-to-video';
  const needsImageInput = type === 'image-to-image' || type === 'image-to-video';
  // Every model accepts at least 1 reference; dedicated-catalog models expose
  // the exact bound via input_references {min,max}. Chat models fall back to 4.
  const maxReferenceImages = Math.max(1, caps?.maxReferenceImages ?? 4);

  // ── Generation mutations ──────────────────────────────────────────────────
  const imageMutation = useMutation({
    mutationFn: () => {
      // Dynamic mapping: descriptor values → request fields, everything
      // unknown → providerOptions. No model-specific branches. Dedicated
      // controls write directly into paramValues (single source of truth);
      // chat-models (no descriptors) keep their typed state fields.
      const dynamic = mapImageParams(paramValues, caps?.parameters ?? []);
      return api.generateImage({
        model: modelId,
        prompt,
        negativePrompt:
          caps?.supportsNegativePrompt && negativePrompt.trim()
            ? negativePrompt
            : dynamic.negativePrompt,
        aspectRatio: caps?.parameters.length
          ? dynamic.aspectRatio
          : aspectRatio !== 'auto'
            ? aspectRatio
            : undefined,
        resolution: caps?.parameters.length
          ? dynamic.resolution
          : resolution !== 'auto'
            ? resolution
            : undefined,
        quality: caps?.parameters.length
          ? dynamic.quality
          : quality !== 'auto'
            ? quality
            : undefined,
        n: caps?.parameters.length
          ? dynamic.n
          : caps?.supportsMultipleOutputs && outputs > 1
            ? outputs
            : undefined,
        seed: (seedMode === 'custom' && seed ? Number(seed) : undefined) ?? dynamic.seed,
        referenceImages:
          needsImageInput && referenceImages.length > 0
            ? referenceImages.map((img) => ({ url: img.dataUrl, name: img.name }))
            : undefined,
        providerOptions: {
          ...(dynamic.providerOptions ?? {}),
          ...(parseAdvancedJson(advancedJson) ?? {}),
        },
      });
    },
    onSuccess: (data) => {
      toast.success(t.toasts.imageSuccess);
      setResultMedia(data.media.map((m) => ({ url: m.url, kind: 'image' })));
      setJobStatus(null);
      void queryClient.invalidateQueries({ queryKey: ['media'] });
      void queryClient.invalidateQueries({ queryKey: ['history'] });
    },
    onError: (err) =>
      toast.error(
        t.toasts.generationFailed,
        err instanceof ClientApiError ? err.userMessage : undefined,
      ),
  });

  const videoMutation = useMutation({
    mutationFn: () =>
      api.generateVideo({
        model: modelId,
        prompt,
        negativePrompt:
          caps?.supportsNegativePrompt && negativePrompt.trim() ? negativePrompt : undefined,
        duration: typeof duration === 'number' ? duration : undefined,
        resolution: resolution !== 'auto' ? resolution : undefined,
        size: size || undefined,
        aspectRatio: aspectRatio !== 'auto' ? aspectRatio : undefined,
        fps: fps ? Number(fps) : undefined,
        audio: caps?.supportsAudio ? audio : undefined,
        seed: seedMode === 'custom' && seed ? Number(seed) : undefined,
        referenceImages:
          needsImageInput && referenceImages.length > 0
            ? referenceImages.map((img) => ({ url: img.dataUrl, name: img.name }))
            : undefined,
        firstFrame:
          type === 'image-to-video' && firstFrame ? { url: firstFrame.dataUrl } : undefined,
        lastFrame: lastFrame ? { url: lastFrame.dataUrl } : undefined,
        providerOptions: {
          ...Object.fromEntries(
            (caps?.parameters ?? [])
              .filter(
                (d) =>
                  d.group === 'provider' &&
                  paramValues[d.key] !== undefined &&
                  paramValues[d.key] !== '',
              )
              .map((d) => [d.key, paramValues[d.key]]),
          ),
          ...(parseAdvancedJson(advancedJson) ?? {}),
        },
      }),
    onSuccess: (data) => {
      toast.info(t.toasts.videoStarted);
      setJobStatus(data.job.status);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      // Start polling
      pollJob(data.job.id);
    },
    onError: (err) =>
      toast.error(
        t.toasts.generationFailed,
        err instanceof ClientApiError ? err.userMessage : undefined,
      ),
  });

  const pollJob = (jobId: string) => {
    const tick = async () => {
      try {
        const { job } = await api.getJob(jobId);
        setJobStatus(job.status);
        if (job.status === 'completed') {
          toast.success(t.toasts.videoReady);
          const { media } = await api.getMedia({});
          const mine = media.filter((m) => m.jobId === jobId);
          setResultMedia(mine.map((m) => ({ url: m.url, kind: 'video' })));
          void queryClient.invalidateQueries({ queryKey: ['media'] });
          void queryClient.invalidateQueries({ queryKey: ['jobs'] });
          return;
        }
        if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'expired') {
          toast.error(t.toasts.generationFailed, job.error?.userMessage);
          void queryClient.invalidateQueries({ queryKey: ['jobs'] });
          return;
        }
        setTimeout(tick, settingsData?.settings.pollingIntervalMs ?? 5000);
      } catch {
        setTimeout(tick, (settingsData?.settings.pollingIntervalMs ?? 5000) * 2);
      }
    };
    void tick();
  };

  const generating = imageMutation.isPending || videoMutation.isPending;
  const canGenerate =
    apiKeyOk &&
    !!modelId &&
    !!caps &&
    prompt.trim().length > 0 &&
    online &&
    (!needsImageInput || referenceImages.length > 0 || (isVideo && !!firstFrame));

  // ── Live price estimate ─────────────────────────────────────────────────
  const estimate = useMemo<{
    amount?: number;
    currency?: 'USD' | 'IRT';
    derivation: string;
    basis: string;
  } | null>(() => {
    if (!caps) return null;
    if (isVideo) {
      const est = estimateVideoCost(caps, {
        duration: typeof duration === 'number' ? duration : undefined,
        resolution: resolution !== 'auto' ? resolution : undefined,
        audio,
      });
      return {
        amount: est.amount,
        currency: est.currency,
        derivation: est.derivation,
        basis: est.basis,
      };
    }
    const descriptorQuality = caps.parameters.length ? paramValues.quality : quality;
    const est = estimateImageCost(caps, {
      n: caps.supportsMultipleOutputs && outputs > 1 ? outputs : 1,
      resolution: resolution !== 'auto' ? resolution : undefined,
      aspectRatio: aspectRatio !== 'auto' ? aspectRatio : undefined,
      quality: typeof descriptorQuality === 'string' ? descriptorQuality : undefined,
    });
    return {
      amount: est.amount,
      currency: est.currency,
      derivation: est.derivation,
      basis: est.basis,
    };
  }, [caps, isVideo, duration, resolution, aspectRatio, audio, outputs, quality, paramValues]);

  const handleGenerate = () => {
    if (!canGenerate) return;
    if (isVideo) videoMutation.mutate();
    else imageMutation.mutate();
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t.create.title}</h1>
        {keyData?.mockMode && <Badge variant="warning">{t.settings.mockModeActive}</Badge>}
      </div>

      {!apiKeyOk && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
          <span className="flex-1">{t.create.apiKeyRequired}</span>
          <Button size="sm" variant="outline" onClick={() => router.push('/settings')}>
            {t.create.openSettings}
          </Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)_300px]">
        {/* LEFT: controls */}
        <div className="space-y-4">
          <Card className="p-4">
            <Label className="mb-2 block">{t.create.generationType}</Label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  'text-to-image',
                  'image-to-image',
                  'text-to-video',
                  'image-to-video',
                ] as GenerationType[]
              ).map((gt) => (
                <button
                  key={gt}
                  onClick={() => setType(gt)}
                  className={cn(
                    'flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                    type === gt
                      ? 'border-primary/60 bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:bg-accent/40',
                  )}
                >
                  {TYPE_ICONS[gt]}
                  <span className="truncate">
                    {gt === 'text-to-image' && t.create.textToImage}
                    {gt === 'image-to-image' && t.create.imageToImage}
                    {gt === 'text-to-video' && t.create.textToVideo}
                    {gt === 'image-to-video' && t.create.imageToVideo}
                  </span>
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <Label className="mb-2 block">{t.create.model}</Label>
            {modelsLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : providerId ? (
              <ModelSelector
                providerId={providerId}
                value={modelId}
                onChange={(m) => setModelId(m.id)}
                filterType={type}
              />
            ) : (
              <Skeleton className="h-9 w-full" />
            )}
            <div className="mt-2">
              <ModelCapabilitySummary caps={caps} />
            </div>
            {modelsData &&
              modelsData.capabilities.filter((m) => m.supportedGenerationTypes.includes(type))
                .length === 0 && (
                <p className="mt-2 text-xs text-amber-500">{t.create.noModelsForType}</p>
              )}
          </Card>

          {/* Settings — image: every control is driven by capability descriptors.
              DynamicParams renders ONLY parameters without dedicated controls
              (e.g. output_format, background, compression, provider options),
              so no setting can appear twice or in the wrong language. */}
          {!isVideo && caps && (
            <Card className="p-4 space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <Settings2 className="h-3.5 w-3.5" />
                {t.create.imageSettings}
              </p>
              <DynamicParams
                params={caps.parameters}
                values={paramValues}
                onChange={setParamValues}
                labelFor={paramLabelFor}
                providerOptionsLabel={t.params.providerOptions}
              />
              {/* Dedicated controls — single source of truth: paramValues */}
              {caps.supportedAspectRatios.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.aspectRatio}</Label>
                  <Select
                    value={String(paramValues.aspect_ratio ?? 'auto')}
                    onChange={(e) =>
                      setParamValues({ ...paramValues, aspect_ratio: e.target.value })
                    }
                  >
                    {caps.supportedAspectRatios.map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedResolutions.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.resolution}</Label>
                  <Select
                    value={String(paramValues.resolution ?? 'auto')}
                    onChange={(e) => setParamValues({ ...paramValues, resolution: e.target.value })}
                  >
                    {caps.supportedResolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedSizes.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.size}</Label>
                  <Select
                    value={String(paramValues.size ?? '')}
                    onChange={(e) => setParamValues({ ...paramValues, size: e.target.value })}
                  >
                    <option value="">{t.common.auto}</option>
                    {caps.supportedSizes.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedQualities.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.quality}</Label>
                  <Select
                    value={String(paramValues.quality ?? 'auto')}
                    onChange={(e) => setParamValues({ ...paramValues, quality: e.target.value })}
                  >
                    {caps.supportedQualities.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportsMultipleOutputs && (
                <div>
                  <Label className="mb-1 block">{t.common.outputs}</Label>
                  <Select
                    value={String(paramValues.n ?? 1)}
                    onChange={(e) => setParamValues({ ...paramValues, n: Number(e.target.value) })}
                  >
                    {Array.from({ length: caps.maxOutputs }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportsSeed && (
                <div>
                  <Label className="mb-1 block">{t.common.seed}</Label>
                  <div className="flex gap-1.5">
                    <Select
                      value={seedMode}
                      onChange={(e) => setSeedMode(e.target.value as 'random' | 'custom')}
                    >
                      <option value="random">{t.common.random}</option>
                      <option value="custom">{t.common.custom}</option>
                    </Select>
                    {seedMode === 'custom' && (
                      <Input
                        type="number"
                        min={0}
                        value={seed}
                        onChange={(e) => setSeed(e.target.value)}
                        placeholder="12345"
                        className="w-28"
                      />
                    )}
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* Settings — video */}
          {isVideo && caps && (
            <Card className="p-4 space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <Settings2 className="h-3.5 w-3.5" />
                {t.create.videoSettings}
              </p>
              {caps.supportedDurations.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.duration}</Label>
                  <Select
                    value={duration === '' ? '' : String(duration)}
                    onChange={(e) =>
                      setDuration(e.target.value === '' ? '' : Number(e.target.value))
                    }
                  >
                    <option value="">{t.common.auto}</option>
                    {caps.supportedDurations.map((d) => (
                      <option key={d} value={d}>
                        {d}
                        {t.common.seconds}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedResolutions.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.resolution}</Label>
                  <Select value={resolution} onChange={(e) => setResolution(e.target.value)}>
                    <option value="auto">{t.common.auto}</option>
                    {caps.supportedResolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedSizes.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.size}</Label>
                  <Select value={size} onChange={(e) => setSize(e.target.value)}>
                    <option value="">{t.common.auto}</option>
                    {caps.supportedSizes.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportedAspectRatios.length > 0 && (
                <div>
                  <Label className="mb-1 block">{t.common.aspectRatio}</Label>
                  <Select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)}>
                    <option value="auto">{t.common.auto}</option>
                    {caps.supportedAspectRatios.map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {caps.supportsAudio && (
                <div className="flex items-center justify-between">
                  <Label>{t.common.audio}</Label>
                  <Switch checked={audio} onCheckedChange={setAudio} aria-label={t.common.audio} />
                </div>
              )}
              {caps.supportsSeed && (
                <div>
                  <Label className="mb-1 block">{t.common.seed}</Label>
                  <div className="flex gap-1.5">
                    <Select
                      value={seedMode}
                      onChange={(e) => setSeedMode(e.target.value as 'random' | 'custom')}
                    >
                      <option value="random">{t.common.random}</option>
                      <option value="custom">{t.common.custom}</option>
                    </Select>
                    {seedMode === 'custom' && (
                      <Input
                        type="number"
                        min={0}
                        value={seed}
                        onChange={(e) => setSeed(e.target.value)}
                        className="w-28"
                      />
                    )}
                  </div>
                </div>
              )}
              {/* Provider passthrough parameters (e.g. personGeneration) — i18n-labeled */}
              <DynamicParams
                params={caps.parameters}
                values={paramValues}
                onChange={setParamValues}
                labelFor={paramLabelFor}
                providerOptionsLabel={t.params.providerOptions}
              />
            </Card>
          )}

          {/* Advanced */}
          {caps && (
            <Card className="p-4">
              <button
                onClick={() => setAdvancedOpen(!advancedOpen)}
                className="flex w-full items-center justify-between text-xs font-semibold"
                aria-expanded={advancedOpen}
              >
                {t.common.advanced}
                <ChevronDown
                  className={cn('h-4 w-4 transition-transform', advancedOpen && 'rotate-180')}
                />
              </button>
              {advancedOpen && (
                <div className="mt-3 space-y-3">
                  <div>
                    <Label className="mb-1 block">{t.create.jsonParams}</Label>
                    <textarea
                      value={advancedJson}
                      onChange={(e) => {
                        setAdvancedJson(e.target.value);
                        try {
                          if (e.target.value.trim()) JSON.parse(e.target.value);
                          setAdvancedValid(true);
                        } catch {
                          setAdvancedValid(false);
                        }
                      }}
                      rows={4}
                      placeholder='{"provider": {"order": ["..."]}}'
                      className={cn(
                        'w-full rounded-md border bg-transparent p-2 font-mono text-xs',
                        advancedValid ? 'border-input' : 'border-destructive',
                      )}
                    />
                    {!advancedValid && (
                      <p className="mt-1 text-[11px] text-destructive">{t.create.invalidJson}</p>
                    )}
                  </div>
                  {caps.supportedParameters.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {caps.supportedParameters.map((p) => (
                        <Badge key={p} variant="outline">
                          {p}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}
        </div>

        {/* CENTER: prompt + inputs */}
        <div className="space-y-4">
          {needsImageInput && (
            <Card className="p-4">
              <Label className="mb-2 block">{t.common.referenceImage}</Label>
              <MultiImageUpload
                value={referenceImages}
                onChange={setReferenceImages}
                max={maxReferenceImages}
                label={t.common.referenceImage}
              />
            </Card>
          )}

          {type === 'image-to-video' && caps?.supportsFirstFrame && (
            <Card className="p-4">
              <Label className="mb-2 block">{t.common.firstFrame}</Label>
              <ImageUpload
                value={firstFrame}
                onChange={setFirstFrame}
                label={t.common.firstFrame}
                compact
              />
            </Card>
          )}

          {isVideo && caps?.supportsLastFrame && (
            <Card className="p-4">
              <Label className="mb-2 block">{t.common.lastFrame}</Label>
              <ImageUpload
                value={lastFrame}
                onChange={setLastFrame}
                label={t.common.lastFrame}
                compact
              />
            </Card>
          )}

          <Card className="p-4">
            <PromptEditor
              value={prompt}
              onChange={setPrompt}
              kind={isVideo ? 'video' : 'image'}
              textareaRef={promptRef}
            />
            {caps?.supportsNegativePrompt && (
              <div className="mt-3">
                <Label className="mb-1 block">{t.common.negativePrompt}</Label>
                <Input
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder={t.common.negativePrompt}
                />
              </div>
            )}
            <div className="mt-4 flex items-center gap-2">
              <Button
                id="mf-generate-btn"
                size="lg"
                className="flex-1"
                loading={generating}
                disabled={!canGenerate}
                onClick={handleGenerate}
              >
                <Sparkles className="h-4 w-4" />
                {generating
                  ? isVideo
                    ? t.create.processing
                    : t.create.generating
                  : t.create.startGeneration}
              </Button>
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted-foreground">Ctrl+Enter</p>
          </Card>
        </div>

        {/* RIGHT: result */}
        <div className="space-y-4">
          {/* Live price estimate */}
          {caps && (
            <Card className="p-4">
              <p className="mb-2 text-xs font-semibold">{t.create.estimatedCost}</p>
              {estimate?.amount !== undefined ? (
                <div>
                  <p className="text-2xl font-semibold tabular-nums" title={estimate.derivation}>
                    ≈ {formatCost(estimate.amount, estimate.currency)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{estimate.derivation}</p>
                  <Badge variant="warning" className="mt-2">
                    {t.common.estimated}
                  </Badge>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t.create.costUnavailable}</p>
              )}
            </Card>
          )}

          <Card className="p-4">
            <p className="mb-3 text-xs font-semibold">{t.create.result}</p>
            {jobStatus && jobStatus !== 'completed' && (
              <div className="mb-3 flex items-center gap-2 rounded-md border border-primary/40 bg-accent/20 p-2.5 text-xs">
                <span className="h-2 w-2 animate-pulse-soft rounded-full bg-primary" />
                {jobStatus === 'queued' ? t.create.queued : t.create.processing}
              </div>
            )}
            {resultMedia.length === 0 && !generating ? (
              <EmptyState icon={<Sparkles className="h-6 w-6" />} title={t.create.noResult} />
            ) : (
              <div className="space-y-2">
                {generating && <Skeleton className="aspect-square w-full" />}
                {resultMedia.map((m, i) => (
                  <div key={i} className="overflow-hidden rounded-md border">
                    {m.kind === 'video' ? (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <video src={m.url} controls className="w-full" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.url} alt="" className="w-full" />
                    )}
                  </div>
                ))}
                {resultMedia.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => router.push('/gallery')}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t.create.openInGallery}
                  </Button>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function parseAdvancedJson(raw: string): Record<string, unknown> | undefined {
  if (!raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export default function CreatePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <CreatePageInner />
    </Suspense>
  );
}
