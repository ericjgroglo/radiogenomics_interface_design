/**
 * the schema-mapping control.
 *
 * Per column: detected type, sample values, and a role dropdown. Flags unmapped required
 * roles. The detected issues (mixed date formats, inconsistent casing) sit next to the
 * column they concern rather than in a summary banner, because the person fixing them is
 * looking at the column.
 */
import { cx } from '@/lib/cx';
import { percent } from '@/lib/format';
import type { ClinicalColumn, ClinicalRole, Goal } from '@/types/domain';

const ROLES: { value: ClinicalRole; label: string; hint: string }[] = [
  { value: 'sample_id', label: 'Sample ID', hint: 'Joins this table to imaging and expression.' },
  { value: 'survival_time', label: 'Survival time', hint: 'Days, months or years to event or last follow-up.' },
  { value: 'survival_event', label: 'Survival event', hint: '1 if the event happened, 0 if the patient was censored.' },
  { value: 'site', label: 'Acquisition site', hint: 'Enables leave-site-out validation and confound detection.' },
  { value: 'covariate', label: 'Covariate', hint: 'Available for stratification and for checking confounding.' },
  { value: 'ignore', label: 'Ignore', hint: 'Kept in the file, excluded from analysis.' },
];

const KIND_LABEL: Record<ClinicalColumn['kind'], string> = {
  numeric: 'number',
  categorical: 'category',
  boolean: 'boolean',
};

export interface CsvColumnMapperProps {
  columns: ClinicalColumn[];
  onChange: (columnName: string, role: ClinicalRole) => void;
  /** survival roles become required when the goal needs them */
  goal?: Goal;
  className?: string;
}

export function requiredRolesFor(goal: Goal | undefined): ClinicalRole[] {
  const base: ClinicalRole[] = ['sample_id'];
  if (goal === 'fusion_survival') return [...base, 'survival_time', 'survival_event'];
  return base;
}

export function missingRequiredRoles(columns: ClinicalColumn[], goal: Goal | undefined): ClinicalRole[] {
  const assigned = new Set(columns.map((c) => c.role));
  return requiredRolesFor(goal).filter((r) => !assigned.has(r));
}

export function CsvColumnMapper({ columns, onChange, goal, className }: CsvColumnMapperProps) {
  const missing = missingRequiredRoles(columns, goal);

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {missing.length > 0 && (
        <div
          className="flex items-center gap-2 rounded border px-2.5 py-2 text-sec"
          style={{ borderColor: 'var(--negative)', background: 'rgba(248,81,73,0.09)', color: 'var(--negative)' }}
          role="alert"
        >
          <span aria-hidden="true">✕</span>
          <span>
            {missing.map((r) => ROLES.find((x) => x.value === r)?.label).join(' and ')}{' '}
            {missing.length === 1 ? 'has' : 'have'} not been mapped.
            {goal === 'fusion_survival' &&
              ' A survival model needs both a time and an event column. This cannot be run until both are assigned.'}
          </span>
        </div>
      )}

      <div className="panel overflow-hidden">
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
              <th className="text-left font-normal px-2.5 py-1.5 w-[180px]">Column</th>
              <th className="text-left font-normal px-2.5 py-1.5 w-[80px]">Type</th>
              <th className="text-left font-normal px-2.5 py-1.5">First values</th>
              <th className="text-right font-normal px-2.5 py-1.5 w-[70px]">Missing</th>
              <th className="text-left font-normal px-2.5 py-1.5 w-[150px]">Role</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((col) => (
              <tr key={col.name} className="border-b border-subtle last:border-0 align-top">
                <td className="px-2.5 py-1.5">
                  <div className="num text-base text-primary break-words">{col.name}</div>
                  {col.issues.map((issue, i) => (
                    <div key={i} className="text-micro leading-snug mt-0.5" style={{ color: 'var(--caution)' }}>
                      {issue}
                    </div>
                  ))}
                </td>
                <td className="px-2.5 py-1.5 text-sec text-secondary">{KIND_LABEL[col.kind]}</td>
                <td className="px-2.5 py-1.5">
                  <div className="flex flex-wrap gap-1">
                    {col.sampleValues.map((v, i) => (
                      <span
                        key={i}
                        className={cx(
                          'num text-micro px-1 rounded-sm border border-subtle',
                          v === '' ? 'hatch-missing text-tertiary min-w-[26px] inline-block' : 'text-secondary',
                        )}
                      >
                        {v === '' ? '—' : v}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-2.5 py-1.5 text-right">
                  <span
                    className={cx('num text-sec', col.missingRate > 0.2 ? 'text-caution' : 'text-tertiary')}
                  >
                    {percent(col.missingRate)}
                  </span>
                </td>
                <td className="px-2.5 py-1.5">
                  <select
                    value={col.role}
                    onChange={(e) => onChange(col.name, e.target.value as ClinicalRole)}
                    aria-label={`Role for column ${col.name}`}
                    title={ROLES.find((r) => r.value === col.role)?.hint}
                    className={cx(
                      'w-full h-[24px] rounded border bg-raised px-1.5 text-sec text-primary',
                      'transition-colors duration-fast ease-out hover:border-strong',
                      requiredRolesFor(goal).includes(col.role) ? 'border-accent' : 'border-subtle',
                    )}
                  >
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
