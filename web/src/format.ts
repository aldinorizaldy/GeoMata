export const longDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const shortDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Never rounds a part up to all, or something down to nothing. */
export const percent = (v: number) =>
  !Number.isFinite(v) ? 'no data' : v > 0 && v < 0.01 ? 'under 1%' : `${v > 0.99 && v < 1 ? 99 : Math.round(v * 100)}%`;

export const hectares = (v: number) =>
  `${v > 0 && v < 10 ? Math.max(0.1, v).toFixed(1) : Math.round(v).toLocaleString('en')} ha`;
