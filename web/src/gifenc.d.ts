declare module 'gifenc' {
  type Palette = number[][];
  export function GIFEncoder(): { writeFrame(index: Uint8Array, w: number, h: number, o: { palette: Palette; delay: number }): void; finish(): void; bytes(): Uint8Array };
  export function quantize(rgba: Uint8ClampedArray, colours: number): Palette;
  export function applyPalette(rgba: Uint8ClampedArray, p: Palette): Uint8Array;
}
