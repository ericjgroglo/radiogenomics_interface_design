/**
 * icon + label, colored from the modality tokens, with channel count and a
 * missing-channel indicator.
 *
 * Everything comes from the registry (a hardcoded modality string in a screen is a
 * bug), and the glyph is always rendered alongside the color so the encoding is legible
 * without it ( accessibility).
 */
import { cx } from '@/lib/cx';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import type { ModalityId } from '@/types/domain';

export interface ModalityChipProps {
  modality: ModalityId;
  /** channels actually present for this study/sample */
  channels?: string[];
  /** channels the recipe requires; any missing one is called out */
  requiredChannels?: string[];
  size?: 'sm' | 'md';
  /** render as a toggle */
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}

export function ModalityChip({
  modality,
  channels,
  requiredChannels,
  size = 'md',
  selected,
  onClick,
  className,
}: ModalityChipProps) {
  const profile = MODALITY_REGISTRY[modality];
  const color = `var(${profile.colorVar})`;

  const expected = requiredChannels ?? profile.channels;
  const missing = channels ? expected.filter((c) => !channels.includes(c)) : [];
  const shown = channels?.length ?? profile.channels.length;

  const interactive = Boolean(onClick);
  const Tag = interactive ? 'button' : 'span';

  return (
    <Tag
      {...(interactive ? { type: 'button' as const, onClick, 'aria-pressed': selected } : {})}
      title={channels ? `${profile.label}: ${channels.join(', ') || 'no channels'}` : profile.label}
      className={cx(
        'inline-flex items-center gap-1.5 rounded border align-middle whitespace-nowrap',
        size === 'sm' ? 'h-[18px] px-1.5 text-micro' : 'h-[22px] px-2 text-sec',
        interactive && 'transition-colors duration-fast ease-out hover:border-strong',
        selected ? 'bg-raised' : 'bg-panel',
        className,
      )}
      style={{
        borderColor: selected ? color : 'var(--border-subtle)',
        boxShadow: selected ? `inset 0 0 0 1px ${color}` : undefined,
      }}
    >
      {/* the glyph carries the identity; color is reinforcement, never the only channel */}
      <span
        className="num font-medium tracking-tight"
        style={{ color }}
        aria-hidden="true"
      >
        {profile.glyph}
      </span>
      <span className="text-primary">{profile.label}</span>
      {channels !== undefined && (
        <span className="num text-tertiary">
          {shown}/{expected.length}
        </span>
      )}
      {missing.length > 0 && (
        <span
          className="num text-caution"
          title={`Missing: ${missing.join(', ')}`}
          aria-label={`Missing channels: ${missing.join(', ')}`}
        >
          ⚠ {missing.length}
        </span>
      )}
    </Tag>
  );
}

/** A row of chips with a stable order, for cohort tables and result headers. */
export function ModalityChipRow({
  modalities,
  channelsByModality,
  size = 'sm',
  className,
}: {
  modalities: ModalityId[];
  channelsByModality?: Partial<Record<ModalityId, string[]>>;
  size?: 'sm' | 'md';
  className?: string;
}) {
  if (modalities.length === 0) {
    return <span className={cx('text-tertiary text-sec', className)}>—</span>;
  }
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-1', className)}>
      {modalities.map((m) => (
        <ModalityChip key={m} modality={m} channels={channelsByModality?.[m]} size={size} />
      ))}
    </span>
  );
}
