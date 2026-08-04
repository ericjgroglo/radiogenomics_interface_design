/**
 * Formatting rules . Centralised so "0.82 [0.74–0.89]" looks identical in a table
 * cell, a tooltip and a chart label, and so nothing accidentally renders a bare number
 * where an interval is required.
 */

export const EN_DASH = '–';
export const MISSING = '—'; // em dash, missing data is explicit, never blank

/** Fixed-decimal, with an explicit missing marker rather than NaN or a blank. */
export function num(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return MISSING;
  return value.toFixed(decimals);
}

export function ci(interval: [number, number] | null | undefined, decimals = 2): string {
  if (!interval || !Number.isFinite(interval[0]) || !Number.isFinite(interval[1])) return MISSING;
  return `[${interval[0].toFixed(decimals)}${EN_DASH}${interval[1].toFixed(decimals)}]`;
}

/** q-values and p-values below the display floor read as "<0.001", never as "0.000". */
export function pValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return MISSING;
  if (value < 0.001) return '<0.001';
  return value.toFixed(3);
}

export function percent(fraction: number | null | undefined, decimals = 0): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return MISSING;
  return `${(fraction * 100).toFixed(decimals)}%`;
}

export function integer(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return MISSING;
  return Math.round(value).toLocaleString('en-US');
}

export function signed(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return MISSING;
  const s = value.toFixed(decimals);
  return value > 0 ? `+${s}` : s;
}

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return MISSING;
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${String(rem).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return MISSING;
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return MISSING;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Truncated hash for the provenance strip; the full value stays available for copy. */
export function truncateHash(hash: string, keep = 7): string {
  if (!hash) return MISSING;
  return hash.length <= keep ? hash : `${hash.slice(0, keep)}…`;
}

/** Do two intervals overlap? The fusion panel and the comparison view both hinge on this. */
export function intervalsOverlap(a: [number, number], b: [number, number]): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

/** Title-case a token like 'leave_site_out' for display. */
export function humanize(token: string): string {
  return token
    .split(/[_\s]+/)
    .map((w) => (w.length <= 2 ? w.toUpperCase : w[0].toUpperCase + w.slice(1)))
    .join(' ');
}

export const VALIDATION_LABELS: Record<string, string> = {
  kfold: 'k-fold',
  stratified_kfold: 'Stratified k-fold',
  leave_site_out: 'Leave-site-out',
  holdout: 'Hold-out',
  nested_cv: 'Nested CV',
};

export const GOAL_LABELS: Record<string, string> = {
  predict_expression: 'Expression prediction',
  fusion_survival: 'Multimodal fusion for survival',
  discovery: 'Discovery',
};

export const FUSION_LABELS: Record<string, string> = {
  early_concat: 'Early concatenation',
  late_average: 'Late averaging',
  gated_attention: 'Gated attention',
  cross_attention: 'Cross-attention',
};

export const TARGET_KIND_LABELS: Record<string, string> = {
  continuous_expression: 'Continuous expression',
  binarized_expression: 'Binarized expression',
  module_score: 'Module score',
  survival: 'Survival',
};

export const ROI_LABELS: Record<string, string> = {
  expert_segmentation: 'Expert segmentation',
  automated_segmentation: 'Automated segmentation',
  whole_image: 'Whole image',
  tissue_mask: 'Tissue mask',
};
