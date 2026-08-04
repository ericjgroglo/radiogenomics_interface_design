/**
 * Shared atoms. Not deliverables. These are the buttons, panels and empty states the
 * fourteen primitives and the screens are assembled from. Kept here so the density and
 * motion rules are applied once rather than re-derived per screen.
 */
import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';

// ---------------------------------------------------------------- button

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  /**
   * "Run is never disabled without an explicit adjacent reason string." Passing a
   * reason is how a button becomes disabled. There is no bare `disabled` path, so the
   * explanation cannot be forgotten.
   */
  disabledReason?: string | null;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent border-accent hover:opacity-90',
  secondary: 'bg-raised border-subtle text-secondary hover:border-strong hover:text-primary',
  ghost: 'bg-transparent border-transparent text-tertiary hover:text-secondary',
  danger: 'bg-transparent border-negative text-negative hover:bg-negative/10',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  disabledReason,
  className,
  children,
  ...rest
}: ButtonProps) {
  const disabled = Boolean(disabledReason) || rest.disabled;
  return (
    <button
      {...rest}
      disabled={disabled}
      title={disabledReason ?? rest.title}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded border font-medium whitespace-nowrap',
        'transition-colors duration-fast ease-out',
        size === 'sm' ? 'h-[22px] px-2 text-micro' : 'h-[26px] px-3 text-sec',
        VARIANTS[variant],
        variant === 'primary' && 'text-[color:var(--bg-base)]',
        disabled && 'opacity-45 cursor-not-allowed',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A primary action with its blocking reason rendered beside it, . */
export function ActionWithReason({
  label,
  reason,
  onClick,
  variant = 'primary',
}: {
  label: string;
  reason: string | null;
  onClick: () => void;
  variant?: ButtonVariant;
}) {
  return (
    <div className="flex items-center gap-2">
      <Button variant={variant} disabledReason={reason} onClick={onClick}>
        {label}
      </Button>
      {reason && (
        <span className="text-sec" style={{ color: 'var(--caution)' }}>
          {reason}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- layout

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx('panel flex flex-col min-w-0', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-3 h-[32px] border-b border-subtle shrink-0">
          <span className="text-sec uppercase tracking-wide text-tertiary truncate">{title}</span>
          {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={cx('p-3 min-w-0', bodyClassName)}>{children}</div>
    </section>
  );
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 mb-2">
      <h2 className="text-md text-primary font-medium">{children}</h2>
      {hint && <span className="text-sec text-tertiary">{hint}</span>}
    </div>
  );
}

/** missing data renders explicitly, never blank, never zero. */
export function Missing({ label = '—', title }: { label?: string; title?: string }) {
  return (
    <span className="text-tertiary num" title={title ?? 'Not available'}>
      {label}
    </span>
  );
}

export function HatchedCell({ title, className }: { title?: string; className?: string }) {
  return (
    <span
      className={cx('hatch-missing inline-block rounded-sm align-middle', className)}
      style={{ minWidth: 28, height: 12 }}
      title={title ?? 'Not acquired'}
      aria-label={title ?? 'Not acquired'}
    />
  );
}

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 px-6 text-center">
      <span className="text-md text-secondary">{title}</span>
      <p className="text-sec text-tertiary max-w-[440px] leading-relaxed">{detail}</p>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sec text-tertiary" role="status">
      <span
        className="inline-block w-3 h-3 rounded-full border-2 border-subtle border-t-[color:var(--accent)] animate-spin"
        aria-hidden="true"
      />
      {label}
    </div>
  );
}

// ---------------------------------------------------------------- data display

export function StatPair({
  label,
  value,
  tone = 'default',
  title,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: 'default' | 'caution' | 'positive' | 'negative';
  title?: string;
}) {
  const color =
    tone === 'caution'
      ? 'var(--caution)'
      : tone === 'positive'
        ? 'var(--positive)'
        : tone === 'negative'
          ? 'var(--negative)'
          : 'var(--text-primary)';
  return (
    <div className="flex flex-col gap-0.5 min-w-0" title={title}>
      <span className="text-micro uppercase tracking-wide text-tertiary truncate">{label}</span>
      <span className="num text-base tabular-nums truncate" style={{ color }}>
        {value}
      </span>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  className,
}: {
  tabs: { id: T; label: string; badge?: ReactNode }[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={cx('flex items-end gap-0.5 border-b border-subtle', className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={active === t.id}
          onClick={ () => onChange(t.id)}
          className={cx(
            'h-[28px] px-3 text-sec border-b-2 -mb-[1px] transition-colors duration-fast ease-out flex items-center gap-1.5',
            active === t.id
              ? 'border-[color:var(--accent)] text-primary'
              : 'border-transparent text-tertiary hover:text-secondary',
          )}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-2 cursor-pointer select-none" title={hint}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-[2px] accent-[color:var(--accent)]"
      />
      <span className="text-sec text-secondary leading-snug">{label}</span>
    </label>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-micro uppercase tracking-wide text-tertiary">{label}</span>
      {children}
      {hint && <span className="text-micro text-tertiary leading-snug">{hint}</span>}
    </label>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
  ...rest
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
  className?: string;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  return (
    <select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cx(
        'h-[26px] rounded border border-subtle bg-raised px-2 text-sec text-primary',
        'hover:border-strong focus:border-accent transition-colors duration-fast ease-out',
        className,
      )}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cx(
        'h-[26px] rounded border border-subtle bg-raised px-2 text-sec text-primary',
        'placeholder:text-tertiary hover:border-strong focus:border-accent transition-colors duration-fast ease-out',
        props.className,
      )}
    />
  );
}
