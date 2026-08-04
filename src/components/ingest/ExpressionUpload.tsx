/**
 * expression matrix upload. Upload → Map → Confirm.
 *
 * The rule that shapes this whole component: unit inference is **stated as a question the
 * user confirms, never as a silent assumption**. Getting it wrong invalidates everything
 * downstream, so the service itself refuses to commit a matrix whose `unitsConfirmed` is
 * false. The screen cannot forget to ask.
 *
 * The distribution histogram and the per-sample library-size bar are here so obvious
 * problems (one sample at 10× depth) are visible *before* any modeling, which is the only
 * point at which they are cheap to fix.
 */
import { useMemo, useRef, useState } from 'react';
import { cx } from '@/lib/cx';
import { getService } from '@/services';
import { buildExpressionDraft, GENE_ID_LABELS, parseCsvText, type RawGrid } from '@/lib/csv';
import { integer, num, percent } from '@/lib/format';
import { mean, quantile } from '@/lib/stats';
import { Button, Panel, Select, Spinner, TermGloss, Toggle } from '@/components/primitives';
import type {
  ExpressionMatrix,
  ExpressionMatrixDraft,
  ExpressionNormalization,
  ExpressionUnits,
} from '@/types/domain';
import { asset } from '@/lib/assets';

const SAMPLE_FILES = [
  { path: asset('data/expression_demo.csv'), label: 'expression_demo.csv', note: '2,400 genes × 380 samples, Ensembl IDs, the ordinary path' },
  { path: asset('data/expression_samples_as_rows.csv'), label: 'expression_samples_as_rows.csv', note: 'transposed, HGNC symbols, tests orientation detection' },
  { path: asset('data/expression_raw_counts.csv'), label: 'expression_raw_counts.csv', note: 'integer counts, tests unit inference' },
  { path: asset('data/expression_near_miss_ids.csv'), label: 'expression_near_miss_ids.csv', note: 'vial-suffixed IDs, tests the fuzzy join' },
];

const UNIT_OPTIONS: { value: ExpressionUnits; label: string }[] = [
  { value: 'counts', label: 'Raw counts' },
  { value: 'tpm', label: 'TPM' },
  { value: 'fpkm', label: 'FPKM' },
  { value: 'log2_tpm', label: 'log2 TPM' },
  { value: 'unknown', label: "I don't know" },
];

const NORMALIZATION_OPTIONS: { value: ExpressionNormalization; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'log2', label: 'log2 transformed' },
  { value: 'zscore', label: 'Z-scored per gene' },
  { value: 'vst', label: 'Variance-stabilizing transform' },
  { value: 'unknown', label: "I don't know" },
];

export interface ExpressionUploadProps {
  draft: ExpressionMatrixDraft | null;
  onDraft: (d: ExpressionMatrixDraft | null) => void;
  onCommitted: (m: ExpressionMatrix) => void;
  committedId: string | null;
}

export function ExpressionUpload({ draft, onDraft, onCommitted, committedId }: ExpressionUploadProps) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [units, setUnits] = useState<ExpressionUnits>('unknown');
  const [normalization, setNormalization] = useState<ExpressionNormalization>('unknown');
  const [confirmed, setConfirmed] = useState(false);
  // The raw grid is kept so the transpose toggle can re-derive the draft from source
  // rather than pivoting already-parsed values. That way the gene-id and unit inference
  // both re-run against whatever is now the label axis, instead of being carried over
  // from a reading of the file that the user has just told us was wrong.
  const [grid, setGrid] = useState<RawGrid | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const applyGrid = (name: string, g: RawGrid, transposed: boolean) => {
    const d = buildExpressionDraft(name, g, transposed);
    onDraft(d);
    setUnits(d.inferredUnits);
    setNormalization(d.inferredNormalization);
    setConfirmed(false);
    return d;
  };

  const load = async (source: File | { path: string; label: string }) => {
    setLoading('parsing');
    setError(null);
    try {
      const text = source instanceof File ? await source.text() : await fetch(source.path).then((r) => r.text());
      const g = parseCsvText(text);
      if (g.header.length === 0) {
        setError('That file did not parse as a table with a header row and at least two columns.');
        return;
      }
      setGrid(g);
      applyGrid(source instanceof File ? source.name : source.label, g, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(null);
    }
  };

  const toggleTranspose = () => {
    if (!draft || !grid) return;
    applyGrid(draft.filename, grid, !draft.transposed);
  };

  const commit = async () => {
    if (!draft) return;
    setLoading('committing');
    setError(null);
    try {
      const matrix = await getService().commitExpressionMatrix({
        ...draft,
        inferredUnits: units,
        inferredNormalization: normalization,
        unitsConfirmed: confirmed,
      });
      onCommitted(matrix);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(null);
    }
  };

  if (!draft) {
    return (
      <Panel title="Step 1, upload">
        <div className="flex flex-col gap-3">
          <p className="text-sec text-secondary max-w-[720px] leading-relaxed">
            Drop a gene expression matrix. Either orientation works, the parser detects which axis
            carries gene identifiers and tells you what it concluded and why.
          </p>

          <div className="flex items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.tsv,.txt"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && load(e.target.files[0])}
            />
            <Button variant="primary" onClick={ () => fileInput.current?.click}>
              Choose a CSV
            </Button>
            {loading && <Spinner label="parsing…" />}
          </div>

          <div className="flex flex-col gap-1.5 mt-1">
            <span className="text-micro uppercase tracking-wide text-tertiary">Or use a generated sample</span>
            {SAMPLE_FILES.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={ () => load(f)}
                className="text-left flex items-baseline gap-2 px-2 py-1 rounded hover:bg-raised transition-colors duration-fast ease-out"
              >
                <span className="num text-sec text-accent">{f.label}</span>
                <span className="text-micro text-tertiary">{f.note}</span>
              </button>
            ))}
          </div>

          {error && (
            <span className="text-sec" style={{ color: 'var(--negative)' }}>
              {error}
            </span>
          )}
        </div>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <OrientationPanel draft={draft} onReset={ () => { onDraft(null); setGrid(null); }} onTranspose={toggleTranspose} />
      <DistributionPanel draft={draft} />
      <UnitsPanel
        draft={draft}
        units={units}
        normalization={normalization}
        confirmed={confirmed}
        onUnits={setUnits}
        onNormalization={setNormalization}
        onConfirm={setConfirmed}
      />

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          disabledReason={
            committedId
              ? null
              : !confirmed
                ? 'Confirm what these values are before committing, an unconfirmed unit silently rescales every result downstream.'
                : null
          }
          onClick={commit}
        >
          {committedId ? 'Committed ✓' : loading === 'committing' ? 'Committing…' : 'Commit this matrix'}
        </Button>
        {!confirmed && !committedId && (
          <span className="text-sec" style={{ color: 'var(--caution)' }}>
            Confirm the units. The workbench will not commit a matrix whose units it only guessed at.
          </span>
        )}
        {error && (
          <span className="text-sec" style={{ color: 'var(--negative)' }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

function OrientationPanel({
  draft,
  onReset,
  onTranspose,
}: {
  draft: ExpressionMatrixDraft;
  onReset: () => void;
  onTranspose: () => void;
}) {
  const effective =
    draft.transposed
      ? draft.detectedOrientation === 'genes_x_samples'
        ? 'samples_x_genes'
        : 'genes_x_samples'
      : draft.detectedOrientation;
  const orientationLabel =
    (effective === 'genes_x_samples' ? 'genes as rows, samples as columns' : 'samples as rows, genes as columns') +
    (draft.transposed ? ' (transposed by you)' : ' (detected)');
  const unresolvedShare = draft.unresolvedGeneCount / Math.max(1, draft.geneIds.length);

  return (
    <Panel
      title={`Step 2, map · ${draft.filename}`}
      actions={
        <>
          <Button size="sm" onClick={onTranspose}>
            {draft.transposed ? 'Undo transpose' : 'Transpose'}
          </Button>
          <Button size="sm" onClick={onReset}>
            Choose a different file
          </Button>
        </>
      }
      bodyClassName="flex flex-col gap-3"
    >
      <div className="grid grid-cols-3 gap-4">
        <Detected label="Orientation" value={orientationLabel} />
        <Detected label="Gene identifiers" value={GENE_ID_LABELS[draft.geneIdType]} />
        <Detected label="Shape" value={`${integer(draft.geneIds.length)} genes × ${integer(draft.sampleIds.length)} samples`} />
      </div>

      {unresolvedShare > 0 && (
        <div
          className="rounded border px-2.5 py-2 text-sec leading-relaxed"
          style={{ borderColor: 'var(--caution)', background: 'rgba(210,153,34,0.08)', color: 'var(--caution)' }}
        >
          {integer(draft.unresolvedGeneCount)} of {integer(draft.geneIds.length)} rows ({percent(unresolvedShare, 1)}) did not
          resolve to a recognizable {GENE_ID_LABELS[draft.geneIdType].toLowerCase()}. They are kept and marked rather than
          dropped, an unresolvable identifier is usually a versioned or retired ID, not a corrupt row, and
          silently discarding it would change your gene universe without telling you.
        </div>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-micro uppercase tracking-wide text-tertiary">First 5 × 6 block, as read</span>
        <div className="overflow-x-auto">
          <table className="border-collapse text-micro">
            <thead>
              <tr>
                {draft.rawHeader.slice(0, 6).map((h, i) => (
                  <th key={i} className="num text-left font-normal text-tertiary border border-subtle px-1.5 py-0.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {draft.rawPreview.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td
                      key={c}
                      className={cx(
                        'num border border-subtle px-1.5 py-0.5 whitespace-nowrap',
                        c === 0 ? 'text-secondary' : 'text-primary text-right',
                      )}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

function Detected({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-micro uppercase tracking-wide text-tertiary">{label}</span>
      <span className="text-base text-primary">{value}</span>
    </div>
  );
}

/**
 * The distribution and the library sizes. wants both visible before modeling, so an
 * outlier sample is caught here rather than being discovered in the results.
 */
function DistributionPanel({ draft }: { draft: ExpressionMatrixDraft }) {
  const maxCount = Math.max(...draft.valueHistogram.map((b) => b.count), 1);

  const libStats = useMemo(() => {
    const totals = draft.librarySizes.map((l) => l.total).filter(Number.isFinite);
    if (totals.length === 0) return null;
    const sorted = [...totals].sort((a, b) => a - b);
    const med = quantile(sorted, 0.5);
    const outliers = draft.librarySizes.filter((l) => l.total > med * 2.5 || l.total < med * 0.4);
    return { med, max: sorted[sorted.length - 1], min: sorted[0], outliers, mean: mean(totals) };
  }, [draft.librarySizes]);

  const libMax = Math.max(...draft.librarySizes.map((l) => l.total), 1);

  return (
    <Panel title="Distribution and depth" bodyClassName="grid grid-cols-2 gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="text-micro uppercase tracking-wide text-tertiary">Value distribution</span>
        <div className="flex items-end gap-[1px] h-[90px]" role="img" aria-label="Histogram of expression values">
          {draft.valueHistogram.map((b, i) => (
            <div
              key={i}
              className="flex-1 bg-accent/70 rounded-t-sm min-h-[1px]"
              style={{ height: `${(b.count / maxCount) * 100}%` }}
              title={`${num(b.bin, 2)} → ${integer(b.count)} values`}
            />
          ))}
        </div>
        <div className="flex justify-between num text-micro text-tertiary">
          <span>{num(draft.valueHistogram[0]?.bin, 1)}</span>
          <span>{num(draft.valueHistogram[draft.valueHistogram.length - 1]?.bin, 1)}</span>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-micro uppercase tracking-wide text-tertiary">
          Per-sample library size ({draft.librarySizes.length} samples)
        </span>
        <div className="flex items-end gap-[1px] h-[90px]" role="img" aria-label="Library size per sample">
          {draft.librarySizes.map((l) => {
            const outlier = libStats ? l.total > libStats.med * 2.5 || l.total < libStats.med * 0.4 : false;
            return (
              <div
                key={l.sampleId}
                className={cx('flex-1 rounded-t-sm min-h-[1px]', outlier ? 'bg-caution' : 'bg-secondary/40')}
                style={{ height: `${(l.total / libMax) * 100}%` }}
                title={`${l.sampleId}: ${integer(l.total)}`}
              />
            );
          })}
        </div>
        {libStats && (
          <span className={cx('text-micro leading-snug', libStats.outliers.length > 0 ? 'text-caution' : 'text-tertiary')}>
            {libStats.outliers.length > 0
              ? `${libStats.outliers.length} sample${libStats.outliers.length === 1 ? '' : 's'} sit well outside the rest (${libStats.outliers
                  .slice(0, 3)
                  .map((o) => o.sampleId)
                  .join(', ')}${libStats.outliers.length > 3 ? '…' : ''}). Depth differences this large usually need normalizing before comparison.`
              : `Depth is even across samples, median ${integer(libStats.med)}, range ${integer(libStats.min)} to ${integer(libStats.max)}.`}
          </span>
        )}
      </div>
    </Panel>
  );
}

function UnitsPanel({
  draft,
  units,
  normalization,
  confirmed,
  onUnits,
  onNormalization,
  onConfirm,
}: {
  draft: ExpressionMatrixDraft;
  units: ExpressionUnits;
  normalization: ExpressionNormalization;
  confirmed: boolean;
  onUnits: (u: ExpressionUnits) => void;
  onNormalization: (n: ExpressionNormalization) => void;
  onConfirm: (v: boolean) => void;
}) {
  const changed = units !== draft.inferredUnits || normalization !== draft.inferredNormalization;

  return (
    <Panel title="Step 3, confirm units" bodyClassName="flex flex-col gap-3">
      {/* Asked as a question. Never applied silently. */}
      <div
        className="rounded border px-3 py-2.5 flex flex-col gap-2"
        style={{ borderColor: 'var(--teaching)', background: 'rgba(163,113,247,0.06)' }}
      >
        <span className="text-base font-medium" style={{ color: 'var(--teaching)' }}>
          Are these {UNIT_OPTIONS.find((u) => u.value === draft.inferredUnits)?.label ?? 'values'}?
        </span>
        <p className="text-sec leading-relaxed" style={{ color: 'var(--teaching)' }}>
          {draft.inferenceRationale}
        </p>
      </div>

      <div className="flex gap-4 items-end flex-wrap">
        <label className="flex flex-col gap-1">
          <span className="text-micro uppercase tracking-wide text-tertiary">
            Units <TermGloss term="tpm" />
          </span>
          <Select value={units} onChange={onUnits} options={UNIT_OPTIONS} className="w-[180px]" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-micro uppercase tracking-wide text-tertiary">Normalization already applied</span>
          <Select value={normalization} onChange={onNormalization} options={NORMALIZATION_OPTIONS} className="w-[230px]" />
        </label>
        {changed && (
          <span className="text-sec text-secondary pb-1">
            You have corrected the workbench’s guess. That correction is recorded with the dataset.
          </span>
        )}
      </div>

      {(units === 'unknown' || normalization === 'unknown') && (
        <p className="text-sec leading-relaxed" style={{ color: 'var(--caution)' }}>
          Marking these unknown is allowed and honest, but downstream steps that assume a scale, module
          scoring, thresholding, anything comparing across genes, will carry a caveat you cannot remove
          later.
        </p>
      )}

      <Toggle
        checked={confirmed}
        onChange={onConfirm}
        label={
          <>
            I confirm these values are{' '}
            <span className="text-primary">{UNIT_OPTIONS.find((u) => u.value === units)?.label}</span>
            {normalization !== 'none' && normalization !== 'unknown' && (
              <>
                , already{' '}
                <span className="text-primary">
                  {NORMALIZATION_OPTIONS.find((n) => n.value === normalization)?.label.toLowerCase()}
                </span>
              </>
            )}
            .
          </>
        }
      />
    </Panel>
  );
}
