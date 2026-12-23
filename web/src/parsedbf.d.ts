declare module 'parsedbf' {
  /** Rows of a Shapefile's attribute table. */
  export default function parseDbf(table: DataView, encoding?: string): Record<string, unknown>[];
}
