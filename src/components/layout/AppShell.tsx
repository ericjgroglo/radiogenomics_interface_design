/**
 * The frame every screen sits in.
 *
 * The rail presents the five stages of the workflow in order, with the state of each, so a
 * first-time user can see both where they are and what the sequence is. Stages are numbered
 * and connected; nothing is disabled, because an expert who already has a hypothesis should
 * be able to jump straight to the composer.
 *
 * The header carries the two facts that hold on every screen: which dataset is loaded, and
 * whether anything is sitting in de-identification quarantine.
 */
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace, selectActiveDataset } from '@/store/workspace';
import { countStatuses } from '@/lib/deident';
import { getStudies } from '@/lib/workspace-data';
import { integer, truncateHash } from '@/lib/format';
import { buildWorkflow, nextAction, type Stage } from './workflow';

export function AppShell() {
  const dataset = useWorkspace(selectActiveDataset);
  const staged = useWorkspace((s) => s.stagedReports);
  const experiments = useWorkspace((s) => s.experiments);
  const scans = useWorkspace((s) => s.scans);
  const activeId = useWorkspace((s) => s.activeDatasetId);
  const comparisonIds = useWorkspace((s) => s.comparisonIds);
  const location = useLocation();
  const navigate = useNavigate();

  const counts = countStatuses(staged, dataset ? getStudies() : []);
  const blocked = counts.failed + counts.quarantined;

  const stages = buildWorkflow({
    dataset,
    scan: scans[activeId] ?? null,
    experiments,
    comparisonCount: comparisonIds.length,
    pathname: location.pathname,
  });
  const next = nextAction(stages);
  const onSystemPage = location.pathname.startsWith('/kitchen-sink');

  return (
    <div className="flex h-full w-full overflow-hidden bg-base">
      {/* ---------------------------------------------------------- rail */}
      <nav
        className="shrink-0 border-r border-subtle bg-panel flex flex-col"
        style={{ width: 'var(--rail-w)' }}
        aria-label="Workflow"
      >
        <div className="h-[var(--header-h)] flex items-center px-4 border-b border-subtle shrink-0">
          <span className="text-base text-primary font-medium leading-tight">
            Radiogenomics
            <span className="text-tertiary font-normal"> Workbench</span>
          </span>
        </div>

        <ol className="flex flex-col py-3 px-2 gap-0.5">
          {stages.map((s, i) => (
            <li key={s.id} className="contents">
              <StageLink stage={s} last={i === stages.length - 1} />
              {/* Ingest is work that belongs to stage 1 rather than a stage of its own,
                  so it hangs off the cohort step instead of taking a number. */}
              {s.id === 'data' && (
                <NavLink
                  to="/ingest"
                  className={({ isActive }) =>
                    cx(
                      'ml-[34px] mb-0.5 flex items-center gap-1.5 px-2 h-[22px] rounded text-sec transition-colors duration-fast ease-out',
                      isActive ? 'bg-raised text-primary' : 'text-tertiary hover:text-secondary hover:bg-raised/50',
                    )
                  }
                >
                  <span aria-hidden="true" className="text-micro">↥</span> Import data
                </NavLink>
              )}
            </li>
          ))}
        </ol>

        {/* what to do next: always visible, never more than one thing */}
        {!onSystemPage && (
          <div className="mx-2 mb-2 mt-auto">
            <button
              type="button"
              onClick={() => navigate(next.to)}
              className="w-full text-left rounded-md border p-2.5 flex flex-col gap-1 transition-colors duration-fast ease-out hover:brightness-110"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-panel-raised)' }}
            >
              <span className="text-micro uppercase tracking-[0.1em] text-tertiary">Suggested next</span>
              <span className="text-sec text-primary font-medium">{next.label}</span>
              <span className="text-micro text-tertiary leading-snug">{next.why}</span>
            </button>
          </div>
        )}

        <div className={cx('px-2 pb-2 border-t border-subtle pt-2', onSystemPage && 'mt-auto')}>
          <NavLink
            to="/kitchen-sink"
            className={({ isActive }) =>
              cx(
                'flex items-center gap-2 px-2 h-[26px] rounded text-sec transition-colors duration-fast ease-out',
                isActive ? 'bg-raised text-primary' : 'text-tertiary hover:text-secondary hover:bg-raised/50',
              )
            }
          >
            <span aria-hidden="true">◈</span> Design system
          </NavLink>
        </div>
      </nav>

      {/* ---------------------------------------------------------- main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-[var(--header-h)] shrink-0 border-b border-subtle bg-panel flex items-center gap-4 px-6">
          {dataset ? (
            <div className="flex items-baseline gap-3 min-w-0">
              <span className="text-base text-primary truncate">{dataset.name}</span>
              <span className="num text-micro text-tertiary whitespace-nowrap">
                {integer(dataset.sampleIds.length)} patients
              </span>
              <span className="num text-micro text-tertiary" title={dataset.hash}>
                {truncateHash(dataset.hash)}
              </span>
            </div>
          ) : (
            <span className="text-sec text-tertiary">No dataset loaded</span>
          )}

          <button
            type="button"
            onClick={() => navigate('/ingest')}
            title="De-identification status across the workspace"
            className="ml-auto shrink-0 flex items-center gap-2 h-[24px] px-2.5 rounded-md border text-micro num transition-colors duration-fast ease-out hover:brightness-125"
            style={{
              borderColor: blocked > 0 ? 'var(--caution)' : 'var(--border-subtle)',
              background: blocked > 0 ? 'rgba(210,153,34,0.08)' : 'transparent',
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: blocked > 0 ? 'var(--caution)' : 'var(--positive)' }}
              aria-hidden="true"
            />
            {blocked > 0 ? (
              <span style={{ color: 'var(--caution)' }}>
                {blocked} file{blocked === 1 ? '' : 's'} in quarantine
              </span>
            ) : (
              <span className="text-secondary">{integer(counts.cleared)} studies cleared</span>
            )}
          </button>
        </header>

        <main className="flex-1 overflow-auto min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function StageLink({ stage, last }: { stage: Stage; last: boolean }) {
  const { state } = stage;

  const dot =
    state === 'done'
      ? { bg: 'var(--positive)', fg: 'var(--bg-base)', ring: 'var(--positive)' }
      : state === 'current'
        ? { bg: 'var(--accent)', fg: 'var(--bg-base)', ring: 'var(--accent)' }
        : state === 'ready'
          ? { bg: 'transparent', fg: 'var(--text-secondary)', ring: 'var(--border-strong)' }
          : { bg: 'transparent', fg: 'var(--text-tertiary)', ring: 'var(--border-subtle)' };

  return (
    <div className="relative">
      {/* connector, drawn behind the marker so the sequence reads as a path */}
      {!last && (
        <span
          aria-hidden="true"
          className="absolute left-[19px] top-[30px] bottom-[-4px] w-px"
          style={{
            background: state === 'done' ? 'var(--positive)' : 'var(--border-subtle)',
            opacity: 0.5,
          }}
        />
      )}
      <NavLink
        to={stage.to}
        title={state === 'waiting' ? `Needs ${stage.needs}` : stage.produces}
        className={cx(
          'relative flex items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-fast ease-out',
          state === 'current' ? 'bg-raised' : 'hover:bg-raised/50',
        )}
      >
        <span
          className="mt-[1px] w-[22px] h-[22px] shrink-0 rounded-full border flex items-center justify-center num text-micro"
          style={{ background: dot.bg, color: dot.fg, borderColor: dot.ring }}
          aria-hidden="true"
        >
          {state === 'done' ? '✓' : stage.n}
        </span>
        <span className="flex flex-col gap-0.5 min-w-0 pt-[1px]">
          <span
            className={cx(
              'text-base leading-tight',
              state === 'current'
                ? 'text-primary font-medium'
                : state === 'waiting'
                  ? 'text-tertiary'
                  : 'text-secondary',
            )}
          >
            {stage.label}
          </span>
          <span className="num text-micro text-tertiary truncate">
            {state === 'waiting' ? `needs ${stage.needs}` : stage.detail}
          </span>
        </span>
      </NavLink>
    </div>
  );
}
