/**
 * Shared popover behaviour for the primitives that need one (DeidentBadge, TermGloss,
 * ProvenanceStrip). Not a deliverable in itself. It exists so the three of them behave
 * identically under keyboard, which 's accessibility requirement demands.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '@/lib/cx';

export interface PopoverProps {
  trigger: (props: {
    ref: React.Ref<HTMLButtonElement>;
    'aria-expanded': boolean;
    'aria-describedby': string | undefined;
    onClick: () => void;
    onMouseEnter: () => void;
    onMouseLeave: () => void;
    onFocus: () => void;
    onBlur: () => void;
  }) => ReactNode;
  children: ReactNode;
  /** hover opens it as well as click, right for definitions, wrong for destructive menus */
  openOnHover?: boolean;
  width?: number;
  placement?: 'bottom-start' | 'bottom-end' | 'top-start';
  className?: string;
}

export function Popover({
  trigger,
  children,
  openOnHover = true,
  width = 320,
  placement = 'bottom-start',
  className,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const margin = 6;
    let left = placement === 'bottom-end' ? rect.right - width : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    const top = placement === 'top-start' ? rect.top - margin : rect.bottom + margin;
    setCoords({ top, left });
  }, [open, placement, width]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onClickAway = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickAway);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickAway);
    };
  }, [open]);

  const cancelHoverClose = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  };

  return (
    <>
      {trigger({
        ref: triggerRef,
        'aria-expanded': open,
        'aria-describedby': open ? id : undefined,
        onClick: () => setOpen((v) => !v),
        onMouseEnter: () => {
          if (!openOnHover) return;
          cancelHoverClose();
          setOpen(true);
        },
        onMouseLeave: () => {
          if (!openOnHover) return;
          hoverTimer.current = setTimeout(() => setOpen(false), 140);
        },
        onFocus: () => openOnHover && setOpen(true),
        onBlur: () => undefined,
      })}
      {open && coords && (
        <div
          ref={panelRef}
          id={id}
          role="tooltip"
          style={{
            position: 'fixed',
            top: placement === 'top-start' ? undefined : coords.top,
            bottom: placement === 'top-start' ? window.innerHeight - coords.top : undefined,
            left: coords.left,
            width,
            zIndex: 60,
          }}
          onMouseEnter={cancelHoverClose}
          onMouseLeave={ () => openOnHover && setOpen(false)}
          className={cx(
            'panel-raised shadow-2xl p-3 text-sec leading-relaxed text-secondary',
            'border-strong',
            className,
          )}
        >
          {children}
        </div>
      )}
    </>
  );
}
