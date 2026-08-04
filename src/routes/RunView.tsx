/**
 * the live training view. Route /experiments/:id/run.
 *
 * "Must be worth watching. This screen is where a skeptical user decides whether the
 * system is a black box."
 *
 * What earns that: the divergence annotation appears because validation loss actually rose
 * for `patience` epochs, not on a timer; the fold table fills in as folds finish so partial
 * signal is visible before the run ends; the live metric refuses to show a number until it
 * means something; and cancel is immediate. The waiting is the design problem, so the
 * screen is built to reward attention rather than merely occupy it.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cx } from '@/lib/cx';
import { getService } from '@/services';
import { useWorkspace } from '@/store/workspace';
import { VALIDATION_LABELS, num, shortTime } from '@/lib/format';
import { ENCODER_LABELS, MODALITY_REGISTRY } from '@/domain/modalities';
import {
  Button,
  EmptyState,
  LiveMetricStrip,
  Panel,
  PhaseProgress,
  ProvenanceStrip,
  Spinner,
  TermGloss,
} from '@/components/primitives';
import type { EpochRecord, Experiment, TrainingTelemetry } from '@/types/domain';

export function RunView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const experiments = useWorkspace((s) => s.experiments);
  const cancelRun = useWorkspace((s) => s.cancelRun);
  const refresh = useWorkspace((s) => s.refreshExperiments);
  const [telemetry, setTelemetry] = useState<TrainingTelemetry | null>(null);
  const [logOpen, setLogOpen] = useState(true);

  const experiment = experiments.find((e) => e.id === id);

  useEffect(() => {
    if (!id) return;
    return getService().subscribeToRun(id, setTelemetry);
  }, [id]);

  // When the run finishes, pull the completed experiment into the store *before* leaving.
  // Navigating first raced the store update and landed on a results screen that still
  // believed the run was in progress.
  useEffect(() => {
    if (telemetry?.phase !== 'done' || !id) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      await refresh();
      if (!cancelled) navigate(`/experiments/${id}`);
    }, 1000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [telemetry?.phase, id, navigate, refresh]);

  if (!experiment) {
    return (
      <div className="p-4">
        <Panel>
          <EmptyState title="No such experiment" detail="It may have been deleted, or the page was reloaded, the mock service keeps experiments in memory only." />
        </Panel>
      </div>
    );
  }

  const t = telemetry ?? experiment.telemetry;
  const running = experiment.status === 'running';

  return (
    <div className="p-4 flex flex-col gap-3 max-w-[1240px]">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-xl text-primary truncate">{experiment.name}</h1>
          <RecipeLine experiment={experiment} />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {running ? (
            <Button
              variant="danger"
              onClick={async () => {
                await cancelRun(experiment.id);
              }}
            >
              Cancel
            </Button>
          ) : (
            <Button variant="primary" onClick={ () => navigate(`/experiments/${experiment.id}`)}>
              View results
            </Button>
          )}
        </div>
      </header>

      <Panel bodyClassName="flex flex-col gap-3">
        <PhaseProgress telemetry={t} />
      </Panel>

      {t && (
        <LiveMetricStrip
          metrics={t.liveMetrics}
          epochs={t.epochs}
          completedFolds={t.completedFolds.length}
          totalFolds={t.totalFolds}
        />
      )}

      <div className="grid grid-cols-[1fr_300px] gap-3 items-start">
        <Panel title="Training and validation loss" bodyClassName="flex flex-col gap-2">
          <LossChart telemetry={t} patience={experiment.computeBudget.patience} />
        </Panel>

        <Panel title={`Folds · ${t?.completedFolds.length ?? 0}/${t?.totalFolds ?? 0}`} bodyClassName="p-0">
          {(t?.completedFolds.length ?? 0) === 0 ? (
            <p className="text-sec text-tertiary p-3 leading-snug">
              Fold results appear here as each one finishes, so partial signal is visible before the run
              ends.
            </p>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
                  <th className="text-left font-normal px-2.5 py-1">Held out</th>
                  <th className="text-right font-normal px-2.5 py-1">metric</th>
                </tr>
              </thead>
              <tbody>
                {t!.completedFolds.map((f) => (
                  <tr key={f.fold} className="border-b border-subtle/60 last:border-0">
                    <td className="px-2.5 py-1 text-sec text-secondary num">{f.heldOutLabel}</td>
                    <td className="px-2.5 py-1 text-right num text-base text-primary">{num(f.metric, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {t && t.completedFolds.length >= 2 && <FoldSpread folds={t.completedFolds} />}
        </Panel>
      </div>

      <Panel
        title="Log"
        actions={
          <Button size="sm" variant="ghost" onClick={ () => setLogOpen((v) => !v)}>
            {logOpen ? 'Collapse' : 'Expand'}
          </Button>
        }
        bodyClassName="p-0"
      >
        {logOpen && <LogStream telemetry={t} />}
      </Panel>

      <ProvenanceStrip provenance={experiment.provenance} lineageExperiments={experiments} onOpenExperiment={(x) => navigate(`/experiments/${x}`)} />

      {running && !t && <Spinner label="waiting for the first telemetry frame…" />}
    </div>
  );
}

function RecipeLine({ experiment }: { experiment: Experiment }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-tertiary">
      <span>{experiment.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')}</span>
      <span>{ENCODER_LABELS[experiment.encoder].label}</span>
      <span>
        {VALIDATION_LABELS[experiment.validation.kind]}
        {experiment.validation.folds ? ` · ${experiment.validation.folds} folds` : ''} · seed{' '}
        {experiment.validation.seed}
      </span>
      <span className="num">{experiment.status}</span>
    </div>
  );
}

/**
 * Both curves on one axis, with the best validation epoch marked and a divergence
 * annotation in plain language. The wording matters here: "validation loss rising.
 * The model is starting to memorize."
 */
function LossChart({ telemetry, patience }: { telemetry: TrainingTelemetry | null; patience: number }) {
  const data = useMemo(() => {
    if (!telemetry) return [];
    // Flatten folds onto one x axis, since the interesting shape is per-fold and repeated.
    return telemetry.epochs.map((e, i) => ({
      i,
      epoch: e.epoch,
      fold: e.fold,
      train: e.trainLoss,
      val: e.valLoss,
    }));
  }, [telemetry]);

  if (!telemetry || data.length < 2) {
    return (
      <div className="h-[240px] flex items-center justify-center text-sec text-tertiary">
        Curves appear once training starts.
      </div>
    );
  }

  const best = telemetry.epochs.reduce<{ idx: number; rec: EpochRecord } | null>(
    (acc, rec, idx) => (!acc || rec.valLoss < acc.rec.valLoss ? { idx, rec } : acc),
    null,
  );
  const diverged = telemetry.divergenceEpoch !== null;
  const divergeIdx = diverged
    ? telemetry.epochs.findIndex(
        (e) => e.fold === telemetry.currentFold && e.epoch === telemetry.divergenceEpoch,
      )
    : -1;

  const foldBoundaries = data.filter((d, i) => i > 0 && d.fold !== data[i - 1].fold).map((d) => d.i);

  return (
    <div className="flex flex-col gap-2">
      <div className="h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 10, bottom: 4, left: -18 }}>
            <CartesianGrid stroke="var(--border-subtle)" strokeOpacity={0.5} vertical={false} />
            <XAxis
              dataKey="i"
              stroke="var(--border-subtle)"
              tick={{ fill: 'var(--text-tertiary)', fontSize: 10 }}
              tickFormatter={(v) => String(data[v as number]?.epoch ?? '')}
            />
            <YAxis
              stroke="var(--border-subtle)"
              tick={{ fill: 'var(--text-tertiary)', fontSize: 10 }}
              width={46}
            />
            <Tooltip
              contentStyle={{
                background: 'var(--bg-panel-raised)',
                border: '1px solid var(--border-strong)',
                borderRadius: 4,
                fontSize: 11,
              }}
              labelFormatter={(v) => `fold ${data[v as number]?.fold} · epoch ${data[v as number]?.epoch}`}
              formatter={(value: number, name) => [value.toFixed(4), name === 'train' ? 'train loss' : 'val loss']}
            />
            {foldBoundaries.map((x) => (
              <ReferenceLine key={x} x={x} stroke="var(--border-subtle)" />
            ))}
            <Line type="monotone" dataKey="train" stroke="var(--text-tertiary)" dot={false} strokeWidth={1.4} isAnimationActive={false} />
            <Line type="monotone" dataKey="val" stroke="var(--accent)" dot={false} strokeWidth={1.6} isAnimationActive={false} />
            {best && (
              <ReferenceDot x={best.idx} y={best.rec.valLoss} r={3.5} fill="var(--positive)" stroke="none" />
            )}
            {divergeIdx >= 0 && <ReferenceLine x={divergeIdx} stroke="var(--caution)" strokeDasharray="3 3" />}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="flex items-center gap-4 text-micro text-tertiary">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-[2px]" style={{ background: 'var(--text-tertiary)' }} /> train
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-[2px]" style={{ background: 'var(--accent)' }} /> validation
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: 'var(--positive)' }} /> best validation epoch
        </span>
        <span>vertical lines are fold boundaries</span>
      </div>

      {diverged && (
        <div
          className="rounded border px-2.5 py-2 text-sec leading-relaxed"
          style={{ borderColor: 'var(--caution)', background: 'rgba(210,153,34,0.08)', color: 'var(--caution)' }}
        >
          Validation loss has risen for {patience} epochs in a row. The model is starting to memorize the
          training patients rather than learn a pattern that generalizes. Training for this fold stopped at
          the best epoch. This is <TermGloss term="overfitting">overfitting</TermGloss>, and it is normal;
          what matters is that the reported score comes from the marked epoch, not the last one.
        </div>
      )}
    </div>
  );
}

/** Fold-to-fold spread. Wide spread means the metric depends heavily on who was held out. */
function FoldSpread({ folds }: { folds: { fold: number; metric: number; heldOutLabel: string }[] }) {
  const values = folds.map((f) => f.metric).filter(Number.isFinite);
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const spread = hi - lo;

  return (
    <div className="px-2.5 py-2 border-t border-subtle flex flex-col gap-1">
      <span className="text-micro text-tertiary">
        spread {num(spread, 3)} ({num(lo, 3)} to {num(hi, 3)})
      </span>
      {spread > 0.12 && (
        <span className="text-micro leading-snug" style={{ color: 'var(--caution)' }}>
          Folds disagree substantially. The headline number will have a wide interval, and it should.
        </span>
      )}
    </div>
  );
}

function LogStream({ telemetry }: { telemetry: TrainingTelemetry | null }) {
  const lines = telemetry?.log ?? [];
  return (
    <div className="max-h-[220px] overflow-y-auto px-2.5 py-1.5 flex flex-col gap-[1px]">
      {lines.length === 0 && <span className="text-sec text-tertiary">No output yet.</span>}
      {lines.map((l, i) => (
        <div key={i} className="flex gap-2 num text-micro leading-[1.5]">
          <span className="text-tertiary shrink-0">{shortTime(l.t)}</span>
          <span
            className={cx(
              'whitespace-pre-wrap break-words',
              l.severity === 'error' ? 'text-negative' : l.severity === 'warn' ? 'text-caution' : 'text-secondary',
            )}
          >
            {l.message}
          </span>
        </div>
      ))}
    </div>
  );
}

