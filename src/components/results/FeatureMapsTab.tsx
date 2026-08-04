/**
 * Feature maps. Encoder channel activations at selectable depth, as a mosaic.
 *
 * "Include a plain-language note that early layers respond to edges and texture, later
 * layers to composition, most users have never seen these and the panel is meaningless
 * without it."
 *
 * The note is therefore not a tooltip. It sits above the mosaic at full size, because a
 * panel that is meaningless without an explanation should not render the explanation as an
 * optional extra.
 */
import { useState } from 'react';
import { cx } from '@/lib/cx';
import { Panel } from '@/components/primitives';
import type { ExperimentResult, FeatureMapSet } from '@/types/domain';

export function FeatureMapsTab({ result }: { result: ExperimentResult }) {
  const [depth, setDepth] = useState<FeatureMapSet['depth']>(result.featureMaps[0]?.depth ?? 'early');
  const active = result.featureMaps.find((f) => f.depth === depth) ?? result.featureMaps[0];

  if (!active) {
    return (
      <Panel>
        <span className="text-sec text-tertiary">
          This run used a handcrafted feature extractor, which has no learned channels to display.
          Inventing some would be a lie about what the recipe did.
        </span>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Encoder activations" bodyClassName="flex flex-col gap-3">
        <div className="flex items-center gap-1">
          {result.featureMaps.map((f) => (
            <button
              key={f.depth}
              type="button"
              onClick={ () => setDepth(f.depth)}
              aria-pressed={depth === f.depth}
              className={cx(
                'h-[24px] px-2.5 rounded border text-sec transition-colors duration-fast ease-out',
                depth === f.depth
                  ? 'border-accent text-primary'
                  : 'border-subtle text-tertiary hover:text-secondary',
              )}
            >
              {f.layerLabel}
            </button>
          ))}
          <span className="num text-micro text-tertiary ml-2">{active.channelUrls.length} channels</span>
        </div>

        {/* the note, at full size, above the mosaic */}
        <p className="text-sec text-secondary leading-relaxed max-w-[880px]">{active.note}</p>

        <div className="grid grid-cols-8 gap-1.5 max-w-[720px]">
          {active.channelUrls.map((url, i) => (
            <figure key={url} className="flex flex-col gap-0.5">
              <img
                src={url}
                alt={`${active.layerLabel} channel ${i}`}
                className="w-full aspect-square rounded-sm border border-subtle"
                loading="lazy"
              />
              <figcaption className="num text-[9px] text-tertiary text-center">{i}</figcaption>
            </figure>
          ))}
        </div>
      </Panel>

      <Panel title="How to read this" bodyClassName="flex flex-col gap-2">
        <p className="text-sec text-secondary leading-relaxed max-w-[880px]">
          Each square is one channel’s response across a representative input. Bright regions are where
          that channel activated. These are worth a minute of attention for one reason: if the late-layer
          channels respond mostly to the image border, the scanner’s field of view or the edge of the
          head rather than to tissue, the model has found a shortcut, and no amount of good performance
          on held-out data from the same scanners will reveal that.
        </p>
        <p className="text-sec text-tertiary leading-relaxed max-w-[880px]">
          What this panel cannot tell you is whether the model is right. It shows what the encoder
          responds to in general, not what it did on any particular patient. For that, use the
          attributions tab, where the heatmap is tied to a specific case and a specific prediction.
        </p>
      </Panel>
    </div>
  );
}
