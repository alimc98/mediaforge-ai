/**
 * Mock AI provider — used when MOCK_AI=true.
 *
 * Returns realistic fake responses so the entire UI can be developed and
 * tested without spending OpenRouter credits. Mock images are generated
 * SVG data URLs; mock video jobs complete after a short delay.
 *
 * This module is ONLY activated by the explicit MOCK_AI environment flag —
 * production mode never routes through it.
 */
import type {
  ImageGenerationRequest,
  OpenRouterImageModel,
  OpenRouterModel,
  OpenRouterVideoModel,
  VideoGenerationRequest,
} from '@/lib/types';
import type { ImageGenerationResult, VideoJobHandle, VideoJobStatus } from '@/lib/openrouter/client';

/** In-memory mock video jobs — kept on globalThis so the state survives
 *  Next.js dev-mode module re-evaluation (each route bundle gets a fresh
 *  module instance; the singleton is shared across the server process). */
const globalForMock = globalThis as unknown as {
  __mediaforgeMockJobs?: Map<string, { createdAt: number }>;
};
const mockJobs = globalForMock.__mediaforgeMockJobs ?? new Map<string, { createdAt: number }>();
globalForMock.__mediaforgeMockJobs = mockJobs;

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

function svgImage(prompt: string, w: number, h: number): string {
  const short = prompt.slice(0, 60).replace(/[<>&]/g, '');
  const hue = Math.abs(hash(prompt)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue},70%,55%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 60) % 360},70%,35%)"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="${w * 0.7}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.18}" fill="rgba(255,255,255,0.25)"/>
  <text x="50%" y="50%" text-anchor="middle" fill="white" font-family="system-ui" font-size="${Math.max(14, Math.min(w, h) / 22)}" opacity="0.9">MOCK</text>
  <text x="50%" y="58%" text-anchor="middle" fill="white" font-family="system-ui" font-size="${Math.max(10, Math.min(w, h) / 40)}" opacity="0.75">${short}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function parseDims(resolution?: string, aspectRatio?: string): { w: number; h: number } {
  const resMatch = resolution?.match(/^(\d+)x(\d+)$/);
  if (resMatch) return { w: Number(resMatch[1]), h: Number(resMatch[2]) };
  const ar = aspectRatio?.split(':').map(Number) ?? [1, 1];
  const base = 1024;
  const w = Math.round(base * Math.sqrt((ar[0] ?? 1) / (ar[1] ?? 1)));
  return { w, h: Math.round(base * Math.sqrt((ar[1] ?? 1) / (ar[0] ?? 1))) };
}

export const mockProvider = {
  getModels(): OpenRouterModel[] {
    const now = Date.now() / 1000;
    return [
      {
        id: 'mock/image-studio-xl',
        name: 'Mock Image Studio XL',
        created: now,
        description:
          'Mock text-to-image model. Supports aspect ratios 1:1, 16:9, 9:16, 4:3 and resolutions 512x512, 1024x1024. Supports negative prompt, seed, quality and n.',
        context_length: 4096,
        architecture: { modality: 'text->image', input_modalities: ['text'], output_modalities: ['image'] },
        pricing: { prompt: '0.000002', completion: '0.000008', image_output: '0.00003' },
        supported_parameters: ['negative_prompt', 'seed', 'n', 'quality'],
      },
      {
        id: 'mock/image-reflux',
        name: 'Mock Image Reflux (img2img)',
        created: now,
        description:
          'Mock image-to-image editing model. Accepts image input, aspect ratios 1:1, 3:2, 2:3, resolution 1024x1024, seed and strength.',
        context_length: 4096,
        architecture: { modality: 'image,text->image', input_modalities: ['text', 'image'], output_modalities: ['image'] },
        pricing: { prompt: '0.000003', completion: '0.000009', image_output: '0.00003' },
        supported_parameters: ['seed', 'strength', 'image'],
      },
      {
        id: 'mock/glm-assistant',
        name: 'Mock GLM Assistant',
        created: now,
        description: 'Mock assistant model for prompt enhancement.',
        context_length: 128000,
        architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: [],
      },
    ];
  },

  /**
   * Mock dedicated image catalog — mirrors /api/v1/images/models shape with
   * structured parameter descriptors so mock mode exercises the exact same
   * capability-driven UI code paths as production.
   */
  getImagesModels(): OpenRouterImageModel[] {
    return [
      {
        id: 'mock/flux-studio',
        name: 'Mock FLUX Studio',
        created: Date.now() / 1000,
        description: 'Mock flagship image model with full parameter support.',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
        supported_parameters: {
          aspect_ratio: { type: 'enum', values: ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9', 'auto'] },
          output_format: { type: 'enum', values: ['png', 'jpeg'] },
          n: { type: 'range', min: 1, max: 1 },
          input_references: { type: 'range', min: 0, max: 8 },
          seed: { type: 'boolean' },
        },
        supports_streaming: false,
        endpoints: 'mock',
      },
      {
        id: 'mock/gpt-studio',
        name: 'Mock GPT Studio',
        created: Date.now() / 1000,
        description: 'Mock image model with quality, background and compression parameters.',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
        supported_parameters: {
          aspect_ratio: { type: 'enum', values: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', 'auto'] },
          quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high'] },
          background: { type: 'enum', values: ['auto', 'opaque'] },
          n: { type: 'range', min: 1, max: 10 },
          input_references: { type: 'range', min: 0, max: 16 },
          output_compression: { type: 'range', min: 0, max: 100 },
        },
        supports_streaming: true,
        endpoints: 'mock',
      },
      {
        id: 'mock/style-refs',
        name: 'Mock Style Refs (requires references)',
        created: Date.now() / 1000,
        description: 'Mock style-consistent model that requires at least one style reference image.',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
        supported_parameters: {
          aspect_ratio: { type: 'enum', values: ['1:1', '2:1', '1:2', '16:9', '9:16', 'auto'] },
          n: { type: 'range', min: 1, max: 6 },
          input_references: { type: 'range', min: 1, max: 10 },
        },
        supports_streaming: false,
        endpoints: 'mock',
      },
    ];
  },

  /**
   * Dedicated Images API mock — receives the BUILT request body (already
   * validated/whitelisted by the request-builder), mirroring production
   * exactly: same code path, same parameter shape, no credits.
   */
  async generateImageWithBody(modelId: string, body: Record<string, unknown>): Promise<ImageGenerationResult> {
    await delay(1400);
    const prompt = String(body.prompt ?? 'mock');
    const aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio : undefined;
    const { w, h } = parseDims(undefined, aspectRatio);
    const n = typeof body.n === 'number' ? body.n : 1;
    const refs = Array.isArray(body.input_references) ? (body.input_references as unknown[]).length : 0;
    const label = refs > 0 ? `${prompt} (i2i, ${refs} ref)` : `${prompt} (dedicated)`;
    return {
      images: Array.from({ length: n }, () => ({ url: svgImage(label, w, h) })),
      usage: { prompt_tokens: 15, completion_tokens: 0, total_tokens: 15, cost: 0.07 * n },
    };
  },

  /** Chat-completions image mock — receives the BUILT request body. */
  async generateChatImageWithBody(modelId: string, body: Record<string, unknown>): Promise<ImageGenerationResult> {
    await delay(1200);
    const messages = Array.isArray(body.messages) ? (body.messages as Array<{ content?: unknown }>) : [];
    const first = messages[0];
    const parts = Array.isArray(first?.content) ? (first!.content as Array<Record<string, unknown>>) : [];
    const textPart = parts.find((p) => p.type === 'text');
    const prompt = typeof textPart?.text === 'string' ? textPart.text : 'mock';
    const imageParts = parts.filter((p) => p.type === 'image_url');
    const label = imageParts.length > 0 ? `${prompt} (i2i chat)` : prompt;
    return {
      images: [{ url: svgImage(label, 1024, 1024) }],
      usage: { prompt_tokens: 20, completion_tokens: 0, total_tokens: 20, cost: 0.04 },
    };
  },

  /**
   * Mock video catalog — mirrors the real /api/v1/videos/models shape
   * (structured capabilities + pricing SKUs) so mock mode exercises the
   * same code paths as production.
   */
  getVideoModels(): OpenRouterVideoModel[] {
    return [
      {
        id: 'mock/video-motion-1',
        name: 'Mock Video Motion 1',
        created: Date.now() / 1000,
        description:
          'Mock text-to-video model with first-frame image-to-video and reference-guided generation.',
        supported_resolutions: ['480p', '720p', '1080p'],
        supported_aspect_ratios: ['16:9', '9:16', '1:1'],
        supported_sizes: ['854x480', '1280x720', '1920x1080', '720x1280', '1080x1080'],
        supported_durations: [4, 6, 8],
        supported_frame_images: ['first_frame'],
        generate_audio: true,
        seed: true,
        pricing_skus: {
          duration_seconds_480p: '0.05',
          duration_seconds_720p: '0.10',
          duration_seconds_1080p: '0.20',
        },
        allowed_passthrough_parameters: ['watermark'],
      },
      {
        id: 'mock/avatar-lite',
        name: 'Mock Avatar Lite',
        created: Date.now() / 1000,
        description: 'Mock image-to-video model that animates a photo into a talking-head video.',
        supported_resolutions: ['720p'],
        supported_aspect_ratios: ['16:9', '9:16', '1:1'],
        supported_sizes: null,
        supported_durations: null,
        supported_frame_images: null,
        generate_audio: false,
        seed: false,
        pricing_skus: { duration_seconds: '0.04' },
        allowed_passthrough_parameters: ['voice_id'],
      },
    ];
  },

  async createVideoJob(_req: VideoGenerationRequest): Promise<VideoJobHandle> {
    await delay(600);
    const jobId = `mock-job-${Date.now().toString(36)}`;
    mockJobs.set(jobId, { createdAt: Date.now() });
    return { jobId, status: 'queued' };
  },

  async getVideoJob(jobId: string): Promise<VideoJobStatus> {
    const job = mockJobs.get(jobId);
    if (!job) return { status: 'failed', error: 'Unknown mock job' };
    const elapsed = Date.now() - job.createdAt;
    if (elapsed < 4000) return { status: 'queued' };
    if (elapsed < 9000) return { status: 'processing', progress: Math.min(0.9, (elapsed - 4000) / 5000) };
    return {
      status: 'completed',
      progress: 1,
      videoUrl: svgVideoUrl(jobId, 1280, 720),
    };
  },

  async enhancePrompt(prompt: string, kind: 'image' | 'video'): Promise<string> {
    await delay(900);
    const style =
      kind === 'video'
        ? 'smooth camera movement, cinematic lighting, 24fps film look, coherent motion'
        : 'highly detailed, professional composition, dramatic lighting, 8k, sharp focus';
    return `${prompt.trim()} — ${style}, rich color grading, atmospheric depth, award-winning quality`;
  },
};

function svgVideoUrl(jobId: string, w: number, h: number): string {
  // Browsers cannot play SVG as video; mock jobs return an animated preview
  // image data URL which the client displays in place of a real video.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <rect width="100%" height="100%" fill="#111"/>
  <text x="50%" y="50%" text-anchor="middle" fill="#8b5cf6" font-family="system-ui" font-size="48">MOCK VIDEO</text>
  <text x="50%" y="58%" text-anchor="middle" fill="#666" font-family="system-ui" font-size="20">${jobId}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}