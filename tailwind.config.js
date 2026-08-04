/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    // Deliberately *replacing* rather than extending the palette. §3 says never use raw
    // Tailwind colors in components; the surest enforcement is for them not to exist.
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      base: 'var(--bg-base)',
      panel: 'var(--bg-panel)',
      raised: 'var(--bg-panel-raised)',
      subtle: 'var(--border-subtle)',
      strong: 'var(--border-strong)',
      primary: 'var(--text-primary)',
      secondary: 'var(--text-secondary)',
      tertiary: 'var(--text-tertiary)',
      accent: 'var(--accent)',
      positive: 'var(--positive)',
      negative: 'var(--negative)',
      caution: 'var(--caution)',
      teaching: 'var(--teaching)',
      'mod-mri': 'var(--modality-mri)',
      'mod-ct': 'var(--modality-ct)',
      'mod-pet': 'var(--modality-pet)',
      'mod-slide': 'var(--modality-slide)',
    },
    extend: {
      fontFamily: {
        ui: 'var(--font-ui)',
        mono: 'var(--font-mono)',
      },
      fontSize: {
        // §3: base 13px, secondary 11px.
        micro: ['10px', '14px'],
        sec: ['11px', '15px'],
        base: ['13px', '18px'],
        md: ['15px', '21px'],
        lg: ['18px', '24px'],
        xl: ['22px', '28px'],
      },
      spacing: {
        row: 'var(--row-base)',
        'row-compact': 'var(--row-compact)',
      },
      borderRadius: {
        DEFAULT: '3px',
        sm: '2px',
        md: '4px',
        lg: '6px',
      },
      transitionDuration: {
        fast: 'var(--motion-fast)',
      },
      transitionTimingFunction: {
        out: 'var(--ease)',
      },
    },
  },
  plugins: [],
};
