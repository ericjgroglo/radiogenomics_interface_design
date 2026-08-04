/**
 * d3 PCA/UMAP plot with lasso selection, color-by dropdown (true value /
 * predicted / residual / site / modality), and selection → action bar.
 *
 * d3 rather than Recharts because of the lasso: is explicit that the brushing and lasso
 * selection are why this chart is not a Recharts chart.
 *
 * "A visible site cluster here is how a user discovers a batch effect themselves
 * rather than being told." Colour-by-site therefore has to be one click away, and the
 * legend has to make separation obvious rather than pretty.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { cx } from '@/lib/cx';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import { num } from '@/lib/format';
import type { EmbeddingPoint, ModalityId } from '@/types/domain';

export type ColorBy = 'trueValue' | 'predictedValue' | 'residual' | 'site' | 'modality';

const COLOR_BY_OPTIONS: { value: ColorBy; label: string }[] = [
  { value: 'trueValue', label: 'True value' },
  { value: 'predictedValue', label: 'Predicted' },
  { value: 'residual', label: 'Residual' },
  { value: 'site', label: 'Acquisition site' },
  { value: 'modality', label: 'Modality' },
];

/** Colorblind-safe categorical ramp for sites. */
const SITE_COLORS = ['#4C8DFF', '#DB6D28', '#8DDB6D', '#A371F7', '#D29922', '#58A6FF'];

export interface SelectionAction {
  label: string;
  onRun: (sampleIds: string[]) => void;
  /** describes what will change before it runs, the refinement bar convention */
  describe?: (sampleIds: string[]) => string;
}

export interface EmbeddingScatterProps {
  points: EmbeddingPoint[];
  method: 'pca' | 'umap';
  onMethodChange?: (m: 'pca' | 'umap') => void;
  actions?: SelectionAction[];
  height?: number;
  className?: string;
}

export function EmbeddingScatter({
  points,
  method,
  onMethodChange,
  actions = [],
  height = 400,
  className,
}: EmbeddingScatterProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [colorBy, setColorBy] = useState<ColorBy>('site');
  const [selected, setSelected] = useState<Set<string>>(new Set);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<EmbeddingPoint | null>(null);

  const data = useMemo(() => points.filter((p) => p.method === method), [points, method]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(320, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sites = useMemo(() => [...new Set(data.map((p) => p.site))].sort(), [data]);
  const modalities = useMemo(() => [...new Set(data.map((p) => p.modality))].sort() as ModalityId[],
    [data],
  );

  const colorFn = useMemo(() => {
    if (colorBy === 'site') {
      const scale = d3.scaleOrdinal<string, string>().domain(sites).range(SITE_COLORS);
      return (p: EmbeddingPoint) => scale(p.site);
    }
    if (colorBy === 'modality') {
      return (p: EmbeddingPoint) => `var(${MODALITY_REGISTRY[p.modality].colorVar})`;
    }
    const values = data
      .map((p) => (colorBy === 'residual' ? p.residual : colorBy === 'trueValue' ? p.trueValue : p.predictedValue))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (values.length === 0) return () => 'var(--text-tertiary)';

    if (colorBy === 'residual') {
      // Diverging around zero, over- and under-prediction are different failures.
      const extent = Math.max(Math.abs(d3.min(values) ?? 0), Math.abs(d3.max(values) ?? 0)) || 1;
      const scale = d3.scaleDiverging(d3.interpolateRdYlBu).domain([extent, 0, -extent]);
      return (p: EmbeddingPoint) => (p.residual === null ? 'var(--border-strong)' : scale(p.residual));
    }
    const scale = d3
      .scaleSequential(d3.interpolateViridis)
      .domain([d3.min(values) ?? 0, d3.max(values) ?? 1]);
    return (p: EmbeddingPoint) => {
      const v = colorBy === 'trueValue' ? p.trueValue : p.predictedValue;
      return v === null || !Number.isFinite(v) ? 'var(--border-strong)' : scale(v);
    };
  }, [colorBy, data, sites]);

  // ---- d3 render ----
  useEffect(() => {
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();
    if (data.length === 0) return;

    const margin = { top: 10, right: 10, bottom: 26, left: 34 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const x = d3
      .scaleLinear()
      .domain(d3.extent(data, (d) => d.x) as [number, number])
      .nice()
      .range([0, innerW]);
    const y = d3
      .scaleLinear()
      .domain(d3.extent(data, (d) => d.y) as [number, number])
      .nice()
      .range([innerH, 0]);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    // axes, quiet
    const axisColor = 'var(--border-subtle)';
    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x).ticks(5).tickSize(-innerH))
      .call((sel) => {
        sel.select('.domain').attr('stroke', axisColor);
        sel.selectAll('.tick line').attr('stroke', axisColor).attr('stroke-opacity', 0.5);
        sel.selectAll('text').attr('fill', 'var(--text-tertiary)').attr('font-size', 10);
      });
    g.append('g')
      .call(d3.axisLeft(y).ticks(5).tickSize(-innerW))
      .call((sel) => {
        sel.select('.domain').attr('stroke', axisColor);
        sel.selectAll('.tick line').attr('stroke', axisColor).attr('stroke-opacity', 0.5);
        sel.selectAll('text').attr('fill', 'var(--text-tertiary)').attr('font-size', 10);
      });

    g.append('text')
      .attr('x', innerW)
      .attr('y', innerH + 22)
      .attr('text-anchor', 'end')
      .attr('fill', 'var(--text-tertiary)')
      .attr('font-size', 10)
      .text(method === 'pca' ? 'PC1' : 'UMAP-1 (approx.)');

    const dots = g
      .append('g')
      .selectAll('circle')
      .data(data)
      .join('circle')
      .attr('cx', (d) => x(d.x))
      .attr('cy', (d) => y(d.y))
      .attr('r', 3.2)
      .attr('fill', (d) => colorFn(d))
      .attr('fill-opacity', (d) => (selected.size === 0 || selected.has(d.sampleId) ? 0.85 : 0.15))
      .attr('stroke', (d) => (selected.has(d.sampleId) ? 'var(--text-primary)' : 'none'))
      .attr('stroke-width', 1)
      .style('cursor', 'pointer')
      .on('mouseenter', (_e, d) => setHovered(d))
      .on('mouseleave', () => setHovered(null))
      .on('click', (event: MouseEvent, d) => {
        setSelected((prev) => {
          const next = new Set(event.shiftKey ? prev : []);
          if (prev.has(d.sampleId) && event.shiftKey) next.delete(d.sampleId);
          else next.add(d.sampleId);
          return next;
        });
      });

    // ---- lasso ----
    let path: [number, number][] = [];
    const lasso = g
      .append('path')
      .attr('fill', 'var(--accent)')
      .attr('fill-opacity', 0.08)
      .attr('stroke', 'var(--accent)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3 2')
      .style('pointer-events', 'none');

    const surface = g
      .insert('rect', ':first-child')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair');

    const pointInPolygon = (px: number, py: number, poly: [number, number][]) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };

    const drag = d3
      .drag<SVGRectElement, unknown>()
      .on('start', (event) => {
        path = [[event.x, event.y]];
      })
      .on('drag', (event) => {
        path.push([event.x, event.y]);
        lasso.attr('d', `M${path.map((p) => p.join(',')).join('L')}Z`);
      })
      .on('end', () => {
        if (path.length > 4) {
          const hit = data.filter((d) => pointInPolygon(x(d.x), y(d.y), path));
          setSelected(new Set(hit.map((d) => d.sampleId)));
        } else {
          setSelected(new Set);
        }
        path = [];
        lasso.attr('d', null);
      });

    surface.call(drag);
    void dots;
  }, [data, width, height, colorFn, selected, method]);

  const selectedPoints = data.filter((p) => selected.has(p.sampleId));

  return (
    <div className={cx('flex flex-col gap-2', className)} ref={wrapRef}>
      {/* controls */}
      <div className="flex flex-wrap items-center gap-2">
        {onMethodChange && (
          <div className="flex items-center gap-1">
            {(['pca', 'umap'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={ () => onMethodChange(m)}
                aria-pressed={method === m}
                className={cx(
                  'h-[22px] px-2 rounded border text-micro uppercase transition-colors duration-fast ease-out',
                  method === m ? 'border-accent text-primary' : 'border-subtle text-tertiary hover:text-secondary',
                )}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        <label className="flex items-center gap-1.5 text-micro text-tertiary">
          color by
          <select
            value={colorBy}
            onChange={(e) => setColorBy(e.target.value as ColorBy)}
            className="h-[22px] rounded border border-subtle bg-raised px-1.5 text-sec text-primary hover:border-strong transition-colors duration-fast ease-out"
          >
            {COLOR_BY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <span className="text-micro text-tertiary ml-auto">
          {selected.size > 0 ? `${selected.size} selected` : 'drag to lasso · shift-click to add'}
        </span>
      </div>

      {/* plot */}
      <div className="panel relative">
        <svg ref={svgRef} width={width} height={height} role="img" aria-label={`${method} embedding of learned image features`} />
        {hovered && (
          <div className="absolute top-2 right-2 panel-raised px-2 py-1.5 text-micro pointer-events-none">
            <div className="num text-primary">{hovered.sampleId}</div>
            <div className="text-tertiary">{hovered.site}</div>
            {hovered.trueValue !== null && (
              <div className="text-tertiary">
                true <span className="num text-secondary">{num(hovered.trueValue, 2)}</span>
              </div>
            )}
            {hovered.predictedValue !== null && (
              <div className="text-tertiary">
                pred <span className="num text-secondary">{num(hovered.predictedValue, 2)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* legend */}
      <Legend colorBy={colorBy} sites={sites} modalities={modalities} data={data} />

      {/* selection → actions */}
      {selected.size > 0 && actions.length > 0 && (
        <div className="panel-raised flex flex-wrap items-center gap-2 p-2">
          <span className="text-sec text-primary">
            {selected.size} case{selected.size === 1 ? '' : 's'} selected
          </span>
          <SelectionSummary points={selectedPoints} />
          <div className="flex flex-wrap gap-1.5 ml-auto">
            {actions.map((a) => (
              <button
                key={a.label}
                type="button"
                title={a.describe?.([...selected])}
                onClick={ () => a.onRun([...selected])}
                className="h-[24px] px-2.5 rounded border border-subtle text-sec text-secondary hover:border-strong hover:text-primary transition-colors duration-fast ease-out"
              >
                {a.label}
              </button>
            ))}
            <button
              type="button"
              onClick={ () => setSelected(new Set)}
              className="h-[24px] px-2 rounded text-sec text-tertiary hover:text-secondary"
            >
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "What do these have in common?" answered inline rather than as a separate action. */
function SelectionSummary({ points }: { points: EmbeddingPoint[] }) {
  if (points.length === 0) return null;
  const bySite = new Map<string, number>;
  for (const p of points) bySite.set(p.site, (bySite.get(p.site) ?? 0) + 1);
  const dominant = [...bySite.entries()].sort((a, b) => b[1] - a[1])[0];
  const share = dominant[1] / points.length;

  const residuals = points.map((p) => p.residual).filter((r): r is number => r !== null);
  const meanResidual = residuals.length ? residuals.reduce((a, b) => a + b, 0) / residuals.length : null;

  return (
    <span className="text-micro text-tertiary">
      {share > 0.7 ? (
        <span style={{ color: 'var(--caution)' }}>
          {Math.round(share * 100)}% are from {dominant[0]}. That is a site cluster, not a biological one
        </span>
      ) : (
        <>spread across {bySite.size} sites</>
      )}
      {meanResidual !== null && <> · mean residual {num(meanResidual, 2)}</>}
    </span>
  );
}

function Legend({
  colorBy,
  sites,
  modalities,
  data,
}: {
  colorBy: ColorBy;
  sites: string[];
  modalities: ModalityId[];
  data: EmbeddingPoint[];
}) {
  if (colorBy === 'site') {
    const scale = d3.scaleOrdinal<string, string>().domain(sites).range(SITE_COLORS);
    return (
      <div className="flex flex-wrap items-center gap-3 text-micro text-tertiary">
        {sites.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ background: scale(s) }} aria-hidden="true" />
            {s}
            <span className="num">{data.filter((p) => p.site === s).length}</span>
          </span>
        ))}
      </div>
    );
  }
  if (colorBy === 'modality') {
    return (
      <div className="flex flex-wrap items-center gap-3 text-micro text-tertiary">
        {modalities.map((m) => (
          <span key={m} className="inline-flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: `var(${MODALITY_REGISTRY[m].colorVar})` }}
              aria-hidden="true"
            />
            {MODALITY_REGISTRY[m].glyph} {MODALITY_REGISTRY[m].label}
          </span>
        ))}
      </div>
    );
  }

  const values = data
    .map((p) => (colorBy === 'residual' ? p.residual : colorBy === 'trueValue' ? p.trueValue : p.predictedValue))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length === 0) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const gradient =
    colorBy === 'residual'
      ? 'linear-gradient(to right, #4575b4, #ffffbf, #d73027)'
      : 'linear-gradient(to right, #440154, #21918c, #fde725)';

  return (
    <div className="flex items-center gap-2 text-micro text-tertiary">
      <span className="num">{num(lo, 2)}</span>
      <span className="h-2 w-[140px] rounded-sm" style={{ background: gradient }} aria-hidden="true" />
      <span className="num">{num(hi, 2)}</span>
      {colorBy === 'residual' && <span>· blue = over-predicted, red = under-predicted</span>}
    </div>
  );
}
