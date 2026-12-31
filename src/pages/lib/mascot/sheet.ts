/**
 * Where each part is on public/mascot/max.webp, and where it belongs on Max.
 * Written by scripts/mascot/cut-max.mjs: change that, not this.
 */

/** x, y, width, height on the sheet; then the same on the puppet. */
export type Part = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const PARTS = {
  headFront: [0, 0, 177, 176, 385, 99, 253, 251],
  headRight: [179, 0, 169, 176, 371, 99, 242, 251],
  headLeft: [350, 0, 162, 176, 399, 99, 231, 251],
  torsoFront: [0, 178, 59, 71, 460, 363, 85, 102],
  torsoSide: [61, 178, 58, 71, 462, 363, 83, 102],
  collarFront: [121, 178, 54, 21, 464, 353, 77, 30],
  collarSide: [177, 178, 56, 20, 461, 354, 80, 28],
  thighFront: [235, 178, 23, 55, 466, 446, 33, 79],
  thighSide: [260, 178, 25, 57, 465, 441, 36, 82],
  bootFront: [287, 178, 46, 75, 438, 509, 66, 107],
  bootSide: [335, 178, 55, 77, 442, 507, 78, 110],
  forearm: [392, 178, 32, 53, 419, 421, 46, 76],
} as const satisfies Record<string, Part>;

export type PartName = keyof typeof PARTS;
