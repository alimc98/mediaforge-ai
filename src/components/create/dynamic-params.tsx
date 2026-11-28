'use client';

/**
 * DynamicParams — renders model controls directly from capability
 * descriptors. No model-specific conditions: a new parameter added upstream
 * (e.g. "steps", "guidance", "moderation") appears automatically.
 *
 * Labels come from the active dictionary (Persian/English) — the descriptor
 * label is only a fallback for unknown keys, so a known parameter never
 * renders twice (once localized, once English) or in the wrong language.
 */
import { Label, Select, Input, Switch } from '@/components/ui/primitives';
import type { ParameterDescriptor } from '@/lib/types';

/**
 * Keys rendered by dedicated first-class controls in the Create page —
 * these must NOT also render here (that caused duplicated settings like
 * "Aspect ratio" + "نسبت تصویر").
 */
export const DEDICATED_CONTROL_KEYS = new Set([
  'aspect_ratio',
  'quality',
  'n',
  'seed',
  'input_references',
  'negative_prompt',
  'resolution',
  'size',
  'duration',
  'fps',
  'audio',
]);

export function DynamicParams({
  params,
  values,
  onChange,
  labelFor,
  excludeKeys,
  providerOptionsLabel = 'Provider options',
}: {
  params: ParameterDescriptor[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  /** i18n label resolver — dictionary wins over descriptor label */
  labelFor: (d: ParameterDescriptor) => string;
  /** keys with dedicated controls (excluded here to avoid duplicates) */
  excludeKeys?: Set<string>;
  providerOptionsLabel?: string;
}) {
  const excluded = excludeKeys ?? DEDICATED_CONTROL_KEYS;
  const renderable = params.filter((d) => !excluded.has(d.key));
  if (renderable.length === 0) return null;

  const set = (key: string, v: unknown) => onChange({ ...values, [key]: v });

  const providerParams = renderable.filter((d) => d.group === 'provider');
  const standardParams = renderable.filter((d) => d.group !== 'provider');

  return (
    <div className="space-y-3">
      {standardParams.map((d) => (
        <ParamControl key={d.key} d={d} label={labelFor(d)} value={values[d.key]} onChange={(v) => set(d.key, v)} />
      ))}

      {providerParams.length > 0 && (
        <details className="rounded-md border border-input p-2">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {providerOptionsLabel} ({providerParams.length})
          </summary>
          <div className="mt-3 space-y-3">
            {providerParams.map((d) => (
              <ParamControl key={d.key} d={d} label={labelFor(d)} value={values[d.key]} onChange={(v) => set(d.key, v)} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function ParamControl({
  d,
  label,
  value,
  onChange,
}: {
  d: ParameterDescriptor;
  label: string;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  return (
    <div>
      <Label className="mb-1 block">{label}</Label>
      {d.type === 'enum' && d.values && (
        <Select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {d.values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
      )}
      {d.type === 'range' && (
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={d.min}
            max={d.max}
            step={d.step ?? 1}
            value={value === undefined || value === null ? '' : String(value)}
            onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
          />
          {d.min !== undefined && d.max !== undefined && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {d.min}–{d.max}
            </span>
          )}
        </div>
      )}
      {d.type === 'boolean' && (
        <Switch checked={value === true} onCheckedChange={onChange} aria-label={label} />
      )}
      {d.type === 'text' && (
        <Input
          type="text"
          value={value === undefined || value === null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
        />
      )}
    </div>
  );
}
