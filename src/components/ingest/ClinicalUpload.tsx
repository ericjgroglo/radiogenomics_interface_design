/**
 * clinical CSV. `<CsvColumnMapper>` assigns each column a role; survival requires
 * both a time and an event column, and the flow blocks until both are mapped when the
 * user's goal is `fusion_survival`.
 *
 * The messy columns in the generated fixture (three date formats in one column, six
 * spellings of two categories) are here to give the mapper real work. Their issues render
 * beside the column rather than in a summary, because the person fixing them is looking at
 * the column.
 */
import { useRef, useState } from 'react';
import { buildClinicalDraft, parseCsvText, survivalMappingComplete } from '@/lib/csv';
import { Button, CsvColumnMapper, EmptyState, Panel, Spinner, missingRequiredRoles } from '@/components/primitives';
import { useWorkspace } from '@/store/workspace';
import { integer } from '@/lib/format';
import type { ClinicalRole, ClinicalTableDraft } from '@/types/domain';
import { asset } from '@/lib/assets';

const SAMPLE = { path: asset('data/clinical.csv'), label: 'clinical.csv' };

export interface ClinicalUploadProps {
  draft: ClinicalTableDraft | null;
  onDraft: (d: ClinicalTableDraft | null) => void;
  onDone: () => void;
}

export function ClinicalUpload({ draft, onDraft, onDone }: ClinicalUploadProps) {
  const goal = useWorkspace((s) => s.goal);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async (source: File | typeof SAMPLE) => {
    setLoading(true);
    setError(null);
    try {
      const text = source instanceof File ? await source.text() : await fetch(source.path).then((r) => r.text());
      const grid = parseCsvText(text);
      onDraft(buildClinicalDraft(source instanceof File ? source.name : source.label, grid));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const setRole = (name: string, role: ClinicalRole) => {
    if (!draft) return;
    onDraft({
      ...draft,
      columns: draft.columns.map((c) => (c.name === name ? { ...c, role } : c)),
    });
  };

  if (!draft) {
    return (
      <Panel>
        <EmptyState
          title="No clinical table loaded"
          detail="Clinical data is optional, but survival modelling needs it, and mapping site here is what makes leave-site-out validation available later."
          action={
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
              <Button onClick={ () => load(SAMPLE)}>Use the generated clinical.csv</Button>
              {loading && <Spinner label="parsing…" />}
            </div>
          }
        />
        {error && (
          <span className="text-sec px-3 pb-3 block" style={{ color: 'var(--negative)' }}>
            {error}
          </span>
        )}
      </Panel>
    );
  }

  const missing = missingRequiredRoles(draft.columns, goal);
  const issueCount = draft.columns.reduce((n, c) => n + c.issues.length, 0);

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title={draft.filename}
        actions={
          <Button size="sm" onClick={ () => onDraft(null)}>
            Choose a different file
          </Button>
        }
        bodyClassName="flex items-center gap-6 flex-wrap"
      >
        <span className="text-sec text-secondary">
          <span className="num text-primary">{integer(draft.rows.length)}</span> rows ·{' '}
          <span className="num text-primary">{draft.columns.length}</span> columns
        </span>
        {issueCount > 0 && (
          <span className="text-sec" style={{ color: 'var(--caution)' }}>
            {issueCount} data quality issue{issueCount === 1 ? '' : 's'} detected, listed beside the columns below
          </span>
        )}
      </Panel>

      <CsvColumnMapper columns={draft.columns} goal={goal} onChange={setRole} />

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          disabledReason={
            missing.length > 0
              ? goal === 'fusion_survival'
                ? 'A survival model needs both a time and an event column. Map them above.'
                : 'Map a sample ID column so this table can be joined.'
              : null
          }
          onClick={onDone}
        >
          Continue to join
        </Button>
        {goal === 'fusion_survival' && !survivalMappingComplete(draft.columns) && (
          <span className="text-sec" style={{ color: 'var(--negative)' }}>
            Survival requires a time column and an event column. Without both, a concordance index
            cannot be computed and the run would be meaningless.
          </span>
        )}
      </div>
    </div>
  );
}
