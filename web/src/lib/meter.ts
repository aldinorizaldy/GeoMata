/** Counts what a worker downloads, so that the page can show it. */
export function countBytes(tell: (bytes: number) => void) {
  let bytes = 0;
  const plain = self.fetch.bind(self);
  self.fetch = async (...a: Parameters<typeof fetch>) => {
    const r = await plain(...a);
    bytes += Number(r.headers.get('content-length') ?? 0);
    tell(bytes);
    return r;
  };
}
