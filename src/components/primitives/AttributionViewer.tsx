/**
 * base image + overlay, opacity slider, colormap toggle, and a mode switch driven
 * by `ModalityProfile.viewer` (slice scroll / single / tile mosaic).
 *
 * The mode is read from the registry, never passed in as a string by a screen. The
 * QC action lives here rather than in the results tab because the moment a reviewer decides
 * the attention is on an artifact is the moment they are looking at it.
 */
import { useEffect, useRef, useState } from 'react';
import { cx } from '@/lib/cx';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import { num } from '@/lib/format';
import type { Attribution, QcFlag } from '@/types/domain';
import { TermGloss } from './TermGloss';

export type Colormap = 'inferno' | 'grayscale';

export interface AttributionViewerProps {
  attribution: Attribution;
  onFlag?: (sampleId: string, reason: QcFlag['reason'], note: string) => void;
  className?: string;
}

const QC_REASONS: { value: QcFlag['reason']; label: string }[] = [
  { value: 'attention_on_artifact', label: 'Attention is on a preprocessing artifact' },
  { value: 'attention_off_tissue', label: 'Attention is off the tissue entirely' },
  { value: 'segmentation_wrong', label: 'The segmentation is wrong' },
  { value: 'other', label: 'Something else' },
];

export function AttributionViewer({ attribution, onFlag, className }: AttributionViewerProps) {
  const profile = MODALITY_REGISTRY[attribution.modality];
  const mode = profile.viewer;

  const [frame, setFrame] = useState(Math.floor(attribution.baseUrls.length / 2));
  const [opacity, setOpacity] = useState(0.55);
  const [colormap, setColormap] = useState<Colormap>('inferno');
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState('');
  const stackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFrame(Math.floor(attribution.baseUrls.length / 2));
    setFlagging(false);
    setNote('');
  }, [attribution.sampleId, attribution.baseUrls.length]);

  // Slice scroll: the wheel moves through the volume, which is how every radiology
  // workstation behaves and the first thing a radiologist will try.
  useEffect(() => {
    const el = stackRef.current;
    if (!el || mode !== 'slice_scroll') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setFrame((f) => Math.max(0, Math.min(attribution.baseUrls.length - 1, f + (e.deltaY > 0 ? 1 : -1))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, attribution.baseUrls.length]);

  const frameCount = attribution.baseUrls.length;

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {/* header */}
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div className="flex items-baseline gap-2">
          <span className="num text-base text-primary">{attribution.sampleId}</span>
          <span className="text-micro text-tertiary">
            {profile.label} · {attribution.site}
          </span>
        </div>
        <div className="flex items-baseline gap-3 text-micro">
          <span className="text-tertiary">
            predicted <span className="num text-primary">{num(attribution.predicted, 2)}</span>
          </span>
          <span className="text-tertiary">
            actual <span className="num text-primary">{num(attribution.actual, 2)}</span>
          </span>
          <span className="text-tertiary">
            residual{' '}
            <span className="num text-primary">{num(attribution.predicted - attribution.actual, 2)}</span>
          </span>
        </div>
      </div>

      {/* viewport */}
      <div ref={stackRef} className="panel p-2 flex items-center justify-center bg-base">
        {mode === 'tile_mosaic' ? (
          <div className="grid grid-cols-4 gap-1 w-full">
            {attribution.baseUrls.map((base, i) => (
              <Frame
                key={i}
                base={base}
                overlay={attribution.overlayUrls[i]}
                opacity={opacity}
                colormap={colormap}
                className="w-full aspect-square"
              />
            ))}
          </div>
        ) : (
          <Frame
            base={attribution.baseUrls[frame]}
            overlay={attribution.overlayUrls[frame]}
            opacity={opacity}
            colormap={colormap}
            className="w-[288px] h-[288px]"
          />
        )}
      </div>

      {/* controls */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {mode === 'slice_scroll' && frameCount > 1 && (
          <label className="flex items-center gap-2 text-micro text-tertiary">
            <span className="w-[36px]">slice</span>
            <input
              type="range"
              min={0}
              max={frameCount - 1}
              value={frame}
              onChange={(e) => setFrame(Number(e.target.value))}
              className="w-[130px] accent-[color:var(--accent)]"
              aria-label="Slice position"
            />
            <span className="num text-secondary w-[42px]">
              {frame + 1}/{frameCount}
            </span>
          </label>
        )}

        <label className="flex items-center gap-2 text-micro text-tertiary">
          <span className="w-[46px]">overlay</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="w-[110px] accent-[color:var(--accent)]"
            aria-label="Overlay opacity"
          />
          <span className="num text-secondary w-[34px]">{Math.round(opacity * 100)}%</span>
        </label>

        <div className="flex items-center gap-1 text-micro">
          <span className="text-tertiary">colormap</span>
          {(['inferno', 'grayscale'] as Colormap[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={ () => setColormap(c)}
              aria-pressed={colormap === c}
              className={cx(
                'h-[20px] px-1.5 rounded border transition-colors duration-fast ease-out',
                colormap === c ? 'border-accent text-primary' : 'border-subtle text-tertiary hover:text-secondary',
              )}
            >
              {c}
            </button>
          ))}
        </div>

        <span className="text-micro text-tertiary ml-auto">
          <TermGloss term={attribution.method === 'gradcam' ? 'gradcam' : 'integrated_gradients'} />
        </span>
      </div>

      {/* QC, clinical expertise re-entering as structured data */}
      <div className="flex flex-col gap-2">
        {attribution.qcFlags.length > 0 && (
          <div className="flex flex-col gap-1">
            {attribution.qcFlags.map((f) => (
              <div
                key={f.id}
                className="flex items-start gap-2 rounded border px-2 py-1.5 text-micro"
                style={{ borderColor: 'var(--caution)', background: 'rgba(210,153,34,0.08)' }}
              >
                <span style={{ color: 'var(--caution)' }} aria-hidden="true">
                  ⚑
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-secondary">
                    {QC_REASONS.find((r) => r.value === f.reason)?.label ?? f.reason}
                  </span>
                  {f.note && <span className="text-tertiary">{f.note}</span>}
                  <span className="text-tertiary">flagged by {f.flaggedBy}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {onFlag &&
          (flagging ? (
            <div className="panel flex flex-col gap-2 p-2.5">
              <span className="text-sec text-primary">What is wrong with this attribution?</span>
              <div className="flex flex-col gap-1">
                {QC_REASONS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={ () => {
                      onFlag(attribution.sampleId, r.value, note);
                      setFlagging(false);
                      setNote('');
                    }}
                    className="text-left text-sec text-secondary hover:text-primary px-2 py-1 rounded hover:bg-raised transition-colors duration-fast ease-out"
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note for whoever reads this next"
                className="h-[24px] rounded border border-subtle bg-raised px-2 text-sec text-primary placeholder:text-tertiary"
              />
              <button
                type="button"
                onClick={ () => setFlagging(false)}
                className="self-start text-micro text-tertiary hover:text-secondary"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={ () => setFlagging(true)}
              className="self-start h-[24px] px-2.5 rounded border border-subtle text-sec text-secondary hover:border-strong hover:text-primary transition-colors duration-fast ease-out"
            >
              ⚑ Flag this attribution
            </button>
          ))}
      </div>
    </div>
  );
}

function Frame({
  base,
  overlay,
  opacity,
  colormap,
  className,
}: {
  base?: string;
  overlay?: string;
  opacity: number;
  colormap: Colormap;
  className?: string;
}) {
  if (!base) {
    return <div className={cx('hatch-missing rounded', className)} aria-label="No image available" />;
  }
  return (
    <div className={cx('relative rounded overflow-hidden bg-base', className)}>
      <img src={base} alt="" className="absolute inset-0 w-full h-full object-cover" draggable={false} />
      {overlay && (
        <img
          src={overlay}
          alt=""
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover"
          style={{
            opacity,
            filter: colormap === 'grayscale' ? 'grayscale(1) contrast(1.3)' : undefined,
            mixBlendMode: colormap === 'grayscale' ? 'screen' : 'normal',
          }}
        />
      )}
    </div>
  );
}
