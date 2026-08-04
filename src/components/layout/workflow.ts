/**
 * The workflow the interface is trying to teach.
 *
 * The screens were previously presented as five peers in a rail, which told a first-time
 * user nothing about the order to visit them in. They are not peers: they are stages, each
 * of which produces the input to the next. This file is the single description of that
 * order and of how far along the user currently is, so the rail, the page headers and the
 * "what next" prompts all agree.
 *
 * A stage is `waiting` when its input does not exist yet. Nothing is hard-blocked, because
 * an expert arriving with a hypothesis should be able to skip straight to the composer;
 * the states are guidance, not gates.
 */
import type { Dataset, Experiment, FeasibilityScan } from '@/types/domain';

export type StageState = 'done' | 'current' | 'ready' | 'waiting';

export interface Stage {
  id: string;
  n: number;
  to: string;
  label: string;
  /** what this stage produces, in the user's terms */
  produces: string;
  /** shown when the stage is not yet reachable */
  needs: string;
  state: StageState;
  /** a short count or status, e.g. "18 candidates" */
  detail: string | null;
}

export interface WorkflowInput {
  dataset: Dataset | undefined;
  scan: FeasibilityScan | null;
  experiments: Experiment[];
  comparisonCount: number;
  pathname: string;
}

export const STAGE_COUNT = 5;

export function buildWorkflow({
  dataset,
  scan,
  experiments,
  comparisonCount,
  pathname,
}: WorkflowInput): Stage[] {
  const completed = experiments.filter((e) => e.status === 'complete' && e.result);
  const running = experiments.filter((e) => e.status === 'running');
  const hasData = Boolean(dataset && dataset.sampleIds.length > 0);

  const raw: Omit<Stage, 'state'>[] = [
    {
      id: 'data',
      n: 1,
      to: '/',
      label: 'Cohort',
      produces: 'A joined, de-identified dataset',
      needs: '',
      detail: hasData ? `${dataset!.sampleIds.length} patients` : 'no data yet',
    },
    {
      id: 'screen',
      n: 2,
      to: '/feasibility',
      label: 'Screen',
      produces: 'A ranked list of imageable targets',
      needs: 'data',
      detail: scan ? `${scan.candidates.length} candidates` : 'not run',
    },
    {
      id: 'build',
      n: 3,
      to: '/compose',
      label: 'Build',
      produces: 'A configured experiment',
      needs: 'data',
      detail: experiments.length ? `${experiments.length} run${experiments.length === 1 ? '' : 's'}` : 'none yet',
    },
    {
      id: 'review',
      n: 4,
      to: completed[0] ? `/experiments/${completed[0].id}` : '/compose',
      label: 'Review',
      produces: 'An interpreted result',
      needs: 'a run',
      detail: running.length
        ? `${running.length} running`
        : completed.length
          ? `${completed.length} complete`
          : 'nothing to read',
    },
    {
      id: 'compare',
      n: 5,
      to: '/compare',
      label: 'Compare',
      produces: 'A defensible side-by-side',
      needs: '2 runs',
      detail:
        comparisonCount >= 2
          ? `${comparisonCount} selected`
          : completed.length >= 2
            ? 'ready'
            : `${completed.length} of 2 runs`,
    },
  ];

  const reached: Record<string, boolean> = {
    data: hasData,
    screen: Boolean(scan),
    build: experiments.length > 0,
    review: completed.length > 0,
    compare: comparisonCount >= 2,
  };
  const reachable: Record<string, boolean> = {
    data: true,
    screen: hasData,
    build: hasData,
    review: completed.length > 0 || running.length > 0,
    compare: completed.length >= 2,
  };

  const active = (to: string, id: string) => {
    if (id === 'data') return pathname === '/' || pathname.startsWith('/ingest');
    if (id === 'review') return pathname.startsWith('/experiments');
    return pathname.startsWith(to) && to !== '/';
  };

  return raw.map((s) => {
    let state: StageState;
    if (active(s.to, s.id)) state = 'current';
    else if (reached[s.id]) state = 'done';
    else if (reachable[s.id]) state = 'ready';
    else state = 'waiting';
    return { ...s, state };
  });
}

/**
 * The single most useful thing to do next, given how far along the user is. Drives the
 * primary action on the workspace and the prompt at the foot of the rail.
 */
export function nextAction(stages: Stage[]): { label: string; to: string; why: string } {
  const byId = Object.fromEntries(stages.map((s) => [s.id, s]));

  if (byId.screen.state === 'ready' || byId.screen.detail === 'not run') {
    return {
      label: 'Screen the data',
      to: '/feasibility',
      why: 'Find out whether anything here is visible on the scans before spending compute on it.',
    };
  }
  if (byId.build.detail === 'none yet') {
    return {
      label: 'Build an experiment',
      to: '/compose',
      why: 'The scan has ranked your targets. Turn the strongest one into a run.',
    };
  }
  if (byId.review.state !== 'waiting' && byId.compare.state === 'waiting') {
    return {
      label: 'Fork this run',
      to: byId.review.to,
      why: 'One run is one number. Change a single thing and compare, so the number means something.',
    };
  }
  return {
    label: 'Compare runs',
    to: '/compare',
    why: 'Put your runs side by side. The view will refuse to rank ones that are not comparable.',
  };
}
