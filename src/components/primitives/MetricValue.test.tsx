/**
 * Covers: "MetricValue.test.tsx, never renders without a CI".
 *
 * 's first listed failure is rendering any metric without a confidence interval. The
 * component cannot be given a metric without one (the type requires it), so what these
 * tests pin down is the harder case: what happens when the interval is present but not
 * *usable*, NaN, Infinity, absent at runtime from untyped data. In every one of those the
 * component must say so rather than quietly showing a bare number.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MetricCell, MetricValue } from './MetricValue';
import type { Metric } from '@/types/domain';

const metric = (overrides: Partial<Metric> = {}): Metric => ({
  name: 'AUC',
  value: 0.81,
  ci95: [0.74, 0.87],
  higherIsBetter: true,
  nullValue: 0.5,
  ...overrides,
});

describe('MetricValue', () => {
  it('renders the value together with its interval', () => {
    render(<MetricValue metric={metric()} />);
    expect(screen.getByText('0.81')).toBeInTheDocument();
    expect(screen.getByText('[0.74–0.87]')).toBeInTheDocument();
  });

  it('associates the interval with the value for screen readers', () => {
    render(<MetricValue metric={metric()} />);
    const value = screen.getByText('0.81');
    const describedBy = value.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe('[0.74–0.87]');
  });

  it('never shows a bare number when the interval is NaN', () => {
    render(<MetricValue metric={metric({ ci95: [NaN, NaN] })} />);
    expect(screen.getByText('0.81')).toBeInTheDocument();
    expect(screen.getByText(/no interval/i)).toBeInTheDocument();
    expect(screen.queryByText(/\[.*\]/)).not.toBeInTheDocument();
  });

  it('never shows a bare number when the interval is missing at runtime', () => {
    // Untyped data from a real backend can violate the contract; the component must not.
    const broken = { name: 'AUC', value: 0.81, higherIsBetter: true } as unknown as Metric;
    render(<MetricValue metric={broken} />);
    expect(screen.getByText(/no interval/i)).toBeInTheDocument();
  });

  it('renders the missing marker rather than NaN when the value itself is absent', () => {
    render(<MetricValue metric={metric({ value: NaN, ci95: [NaN, NaN] })} />);
    expect(screen.queryByText('NaN')).not.toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('withholds the number entirely while a live run is unstable', () => {
    render(<MetricValue metric={metric()} unstable />);
    expect(screen.queryByText('0.81')).not.toBeInTheDocument();
    expect(screen.getByText(/stabilizing/i)).toBeInTheDocument();
  });

  it('shows the metric name when asked', () => {
    render(<MetricValue metric={metric()} showName />);
    expect(screen.getByText('AUC')).toBeInTheDocument();
  });

  it('marks a metric whose interval includes the no-skill value', () => {
    // 0.5 is inside [0.47, 0.65], so this has not demonstrated anything.
    const { container } = render(<MetricValue metric={metric({ value: 0.56, ci95: [0.47, 0.65] })} />);
    const value = screen.getByText('0.56');
    expect(value.className).toMatch(/caution/);
    expect(container.querySelector('.bg-caution')).toBeTruthy();
  });

  it('does not mark a metric whose interval clears the no-skill value', () => {
    const value = render(<MetricValue metric={metric()} />).container.querySelector('.text-primary');
    expect(value).toBeTruthy();
  });
});

describe('MetricCell', () => {
  it('renders value and interval in a table cell', () => {
    render(<MetricCell metric={metric()} />);
    expect(screen.getByText('0.81')).toBeInTheDocument();
    expect(screen.getByText('[0.74–0.87]')).toBeInTheDocument();
  });

  it('says "no CI" rather than rendering the value alone', () => {
    render(<MetricCell metric={metric({ ci95: [NaN, NaN] })} />);
    expect(screen.getByText('no CI')).toBeInTheDocument();
  });

  it('uses tabular numerals so metric columns align on the decimal', () => {
    const { container } = render(<MetricCell metric={metric()} />);
    expect(container.querySelector('.tabular-nums')).toBeTruthy();
  });
});
