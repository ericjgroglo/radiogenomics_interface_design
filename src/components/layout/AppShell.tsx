/**
 * The frame every screen sits in: a narrow rail of routes, the persistent privacy banner
 *, and the active dataset. Chrome-minimal,. The navigation is 44px wide and
 * the banner is one line, because the screen belongs to the data.
 */
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace, selectActiveDataset } from '@/store/workspace';
import { countStatuses } from '@/lib/deident';
import { getStudies } from '@/lib/workspace-data';
import { truncateHash } from '@/lib/format';

const ROUTES: { to: string; label: string; glyph: string; hint: string }[] = [
  { to: '/', label: 'Workspace', glyph: '▤', hint: 'Datasets and experiments' },
  { to: '/ingest', label: 'Ingest', glyph: '↥', hint: 'Privacy gate and CSV mapping' },
  { to: '/feasibility', label: 'Feasibility', glyph: '◎', hint: 'Is this variation imageable?' },
  { to: '/compose', label: 'Compose', glyph: '⊞', hint: 'Build an experiment' },
  { to: '/compare', label: 'Compare', glyph: '⇄', hint: 'Side-by-side results' },
  { to: '/kitchen-sink', label: 'Components', glyph: '◈', hint: 'The design system' },
];

export function AppShell() {
  const dataset = useWorkspace(selectActiveDataset);
  const staged = useWorkspace((s) => s.stagedReports);
  const location = useLocation();

  const counts = countStatuses(staged, dataset ? getStudies() : []);
  const hasProblem = counts.failed > 0 || counts.quarantined > 0;

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* rail */}
      <nav
        className="w-[52px] shrink-0 border-r border-subtle bg-panel flex flex-col items-center py-2 gap-1"
        aria-label="Sections"
      >
        {ROUTES.map((r) => (
          <NavLink
            key={r.to}
            to={r.to}
            end={r.to === '/'}
            title={`${r.label}, ${r.hint}`}
            className={({ isActive }) =>
              cx(
                'w-[40px] h-[40px] rounded flex flex-col items-center justify-center gap-0.5',
                'transition-colors duration-fast ease-out',
                isActive || (r.to !== '/' && location.pathname.startsWith(r.to))
                  ? 'bg-raised text-primary'
                  : 'text-tertiary hover:text-secondary hover:bg-raised/50',
              )
            }
          >
            <span aria-hidden="true" className="text-md leading-none">
              {r.glyph}
            </span>
            <span className="text-[9px] leading-none">{r.label}</span>
          </NavLink>
        ))}
      </nav>

      {/* main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-[30px] shrink-0 border-b border-subtle bg-panel flex items-center gap-4 px-3">
          <span className="text-sec text-primary font-medium">Radiogenomics Workbench</span>

          {dataset && (
            <span className="text-micro text-tertiary flex items-center gap-2">
              <span className="text-secondary">{dataset.name}</span>
              <span className="num">{dataset.sampleIds.length} samples</span>
              <span className="num" title={dataset.hash}>
                {truncateHash(dataset.hash)}
              </span>
            </span>
          )}

          {/* the persistent privacy banner, */}
          <span
            className={cx(
              'ml-auto text-micro num flex items-center gap-2 px-2 h-[20px] rounded border',
              hasProblem ? 'border-caution' : 'border-subtle',
            )}
            title="De-identification status across the workspace"
          >
            <span style={{ color: 'var(--positive)' }}>{counts.cleared} cleared</span>
            <span className="text-tertiary">·</span>
            <span style={{ color: counts.quarantined > 0 ? 'var(--caution)' : 'var(--text-tertiary)' }}>
              {counts.quarantined} quarantined
            </span>
            <span className="text-tertiary">·</span>
            <span style={{ color: counts.failed > 0 ? 'var(--negative)' : 'var(--text-tertiary)' }}>
              {counts.failed} failed
            </span>
            <span className="text-tertiary">·</span>
            <span className="text-tertiary">{counts.pending} pending</span>
          </span>
        </header>

        <main className="flex-1 overflow-auto min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
