'use client';

/**
 * Professional image upload: drag & drop, click, paste from clipboard,
 * file picker. Validates type/size client-side (server re-validates).
 *
 * Paste targeting: several upload slots can be mounted at once (multi
 * references + first frame + last frame). Exactly ONE slot consumes a
 * clipboard IMAGE paste — the one the user last touched (click, focus or
 * drag). The isolation contract lives in '@/lib/paste-target': claims are
 * TRANSIENT (focusing text releases them) and text-only pastes never reach
 * upload handlers. Without a touched slot, the topmost slot is the default.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, X, ImagePlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/stores/toast-store';
import { imageFilesFrom, usePasteTarget } from '@/lib/paste-target';
import { Button, Label } from '@/components/ui/primitives';

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_DIMENSION = 8192;

export interface UploadedImage {
  dataUrl: string;
  name: string;
  width: number;
  height: number;
}

async function fileToUploadedImage(file: File): Promise<UploadedImage> {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new Error('UNSUPPORTED_TYPE');
  }
  if (file.size > MAX_SIZE_BYTES) {
    throw new Error('TOO_LARGE');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(file);
  });
  const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('INVALID_IMAGE'));
    img.src = dataUrl;
  });
  if (dims.width > MAX_DIMENSION || dims.height > MAX_DIMENSION) {
    throw new Error('TOO_LARGE');
  }
  return { dataUrl, name: file.name, ...dims };
}

export function ImageUpload({
  value,
  onChange,
  label,
  compact,
}: {
  value: UploadedImage | null;
  onChange: (img: UploadedImage | null) => void;
  label: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const pasteTarget = usePasteTarget();
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      try {
        const img = await fileToUploadedImage(file);
        onChange(img);
      } catch (err) {
        const code = err instanceof Error ? err.message : 'UNKNOWN';
        if (code === 'UNSUPPORTED_TYPE') toast.error(t.errors.title, 'Use PNG, JPEG, WebP, or GIF.');
        else if (code === 'TOO_LARGE') toast.error(t.errors.title, 'File too large (max 10MB, max 8192px).');
        else toast.error(t.errors.title, 'Could not read this image.');
      }
    },
    [onChange, t],
  );

  // Paste from clipboard — routed by the shared paste-target contract.
  // A paste aimed at a text entry is ALWAYS left to the browser; a text-only
  // clipboard payload is ignored without consuming the claim.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pasteTarget.shouldIgnorePaste(e)) return;
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'));
      if (!item) return; // text/other clipboard content — not ours
      e.preventDefault();
      void handleFile(item.getAsFile());
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFile, pasteTarget]);

  // Drop works in BOTH states (empty dropzone and filled preview) —
  // consistent with the multi-reference upload. Extra files are ignored
  // with feedback: this slot holds exactly one image.
  const handleDropFiles = useCallback(
    (files: Array<File | null | undefined>) => {
      const candidates = files.filter((f): f is File => Boolean(f));
      if (candidates.length === 0) return;
      if (candidates.length > 1) {
        toast.info(t.errors.title, t.create.onlyFirstFileUsed);
      }
      void handleFile(candidates[0]);
    },
    [handleFile, t],
  );

  return (
    <div
      onPointerDown={pasteTarget.claim}
      onFocusCapture={pasteTarget.claim}
      onDragOver={(e) => {
        e.preventDefault();
        pasteTarget.claim();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        handleDropFiles(Array.from(e.dataTransfer.files));
      }}
      className={cn('rounded-md transition-shadow', dragOver && 'ring-1 ring-primary')}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = ''; // allow re-selecting the same file
        }}
      />
      {value ? (
        <div className={cn('group relative overflow-hidden rounded-md border', compact ? 'h-24' : 'h-40')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value.dataUrl} alt={value.name} className="h-full w-full object-cover" />
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/60 px-2 py-1.5 opacity-0 transition-opacity group-hover:opacity-100">
            <span className="truncate text-[11px] text-white">
              {value.width}×{value.height}
            </span>
            <div className="flex gap-1">
              <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()}>
                {t.create.replaceImage}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => onChange(null)}
                aria-label={t.create.removeImage}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          aria-label={label}
          className={cn(
            'flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-center transition-colors',
            compact ? 'min-h-24' : 'min-h-40',
            dragOver ? 'border-primary bg-accent/40' : 'hover:border-primary/50 hover:bg-accent/20',
          )}
        >
          {dragOver ? <Upload className="h-6 w-6 text-primary" /> : <ImagePlus className="h-6 w-6 text-muted-foreground" />}
          <span className="text-xs text-muted-foreground">{t.create.uploadHint}</span>
        </button>
      )}
    </div>
  );
}

/**
 * Multi-reference upload: accepts up to `max` images via multi-select file
 * picker, multi-file drag & drop, or clipboard paste (multiple images). Each
 * uploaded image is appended — ALL of them are sent to the model as
 * input_references (not just the first). One image per slot for models that
 * take exactly one: pass max={1}.
 */
export function MultiImageUpload({
  value,
  onChange,
  max,
  label,
}: {
  value: UploadedImage[];
  onChange: (images: UploadedImage[]) => void;
  max: number;
  label: string;
}) {
  const { t } = useI18n();
  const pasteTarget = usePasteTarget();
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    async (files: Array<File | null | undefined>) => {
      const candidates = files.filter((f): f is File => Boolean(f));
      if (candidates.length === 0) return;
      const remaining = max - value.length;
      if (remaining <= 0) {
        toast.error(t.errors.title, t.create.maxReferencesReached.replace('{{max}}', String(max)));
        return;
      }
      const accepted: UploadedImage[] = [];
      for (const file of candidates) {
        if (accepted.length >= remaining) break;
        try {
          accepted.push(await fileToUploadedImage(file));
        } catch (err) {
          const code = err instanceof Error ? err.message : 'UNKNOWN';
          if (code === 'UNSUPPORTED_TYPE') toast.error(t.errors.title, 'Use PNG, JPEG, WebP, or GIF.');
          else if (code === 'TOO_LARGE') toast.error(t.errors.title, 'File too large (max 10MB, max 8192px).');
          else toast.error(t.errors.title, 'Could not read this image.');
        }
      }
      if (accepted.length > 0) onChange([...value, ...accepted]);
    },
    [value, max, onChange, t],
  );

  // Paste from clipboard (all image items) — routed by the shared
  // paste-target contract. Text-only pastes are ignored silently, and
  // pastes aimed at text entries are never taken.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pasteTarget.shouldIgnorePaste(e)) return;
      const files = imageFilesFrom(e);
      if (files.length === 0) return; // text/other clipboard content — not ours
      e.preventDefault();
      void handleFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFiles, pasteTarget]);

  const atMax = value.length >= max;

  return (
    <div
      onPointerDown={pasteTarget.claim}
      onFocusCapture={pasteTarget.claim}
    >
      <div className="mb-1.5 flex items-center justify-between">
        <Label className="text-xs text-muted-foreground">
          {t.create.referencesCount.replace('{{count}}', String(value.length)).replace('{{max}}', String(max))}
        </Label>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <div
        className={cn(
          'rounded-md border border-dashed p-2 transition-colors',
          dragOver ? 'border-primary bg-accent/40' : 'border-border',
        )}
        onDragOver={(e) => {
          e.preventDefault();
          pasteTarget.claim();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void handleFiles(Array.from(e.dataTransfer.files));
        }}
      >
        {value.length > 0 && (
          <ul className="mb-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {value.map((img, i) => (
              <li key={`${img.name}-${i}`} className="group relative overflow-hidden rounded-md border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.dataUrl} alt={img.name} className="aspect-square w-full object-cover" />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/60 px-1.5 py-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="truncate text-[10px] text-white">
                    {img.width}×{img.height}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChange(value.filter((_, j) => j !== i))}
                    aria-label={t.create.removeImage}
                    className="rounded p-0.5 text-white hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">{i + 1}</span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          onClick={() => {
            if (atMax) {
              toast.error(t.errors.title, t.create.maxReferencesReached.replace('{{max}}', String(max)));
              return;
            }
            inputRef.current?.click();
          }}
          aria-label={label}
          className={cn(
            'flex w-full flex-col items-center justify-center gap-1.5 rounded-md p-4 text-center transition-colors',
            atMax ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent/20',
          )}
        >
          {dragOver ? <Upload className="h-5 w-5 text-primary" /> : <ImagePlus className="h-5 w-5 text-muted-foreground" />}
          <span className="text-xs text-muted-foreground">{t.create.uploadMultipleHint}</span>
        </button>
      </div>
    </div>
  );
}