/**
 * Cuts Max's parts out of his picture into one transparent sheet, and writes
 * down where each part is.
 *
 *   node scripts/mascot/cut-max.mjs <path to robot.png>
 *
 * Writes public/mascot/max.webp and src/pages/lib/mascot/sheet.ts.
 *
 * All numbers are picture coordinates. The poses stand side by side in the
 * picture; `shift` moves a part to where the half-turned one (2nd pose) stands,
 * so that the puppet has one set of joints.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/mascot/cut-max.mjs <path to robot.png>');
  process.exit(1);
}

/** Sheet pixels per picture pixel: enough for 120px tall on a 3x screen. */
const SCALE = 0.7;
const SHEET_WIDTH = 540;
const GAP = 2;

const FRONT = 318;
const LEFT = -857;
/** The front boots end 2px higher in the picture than the half-turned ones. */
const FRONT_LEG = [322, 2];

const SCREEN_FRONT =
  'M110 202C160 200 220 200 255 203C275 206 285 235 285 268C285 300 279 326 252 334C215 337 150 337 112 334C92 330 85 300 85 268C85 235 90 206 110 202Z';
const SCREEN_RIGHT =
  'M482 202C520 200 560 200 585 205C603 212 610 240 610 270C609 305 602 328 582 333C545 336 510 336 482 333C463 328 457 300 457 268C457 230 463 206 482 202Z';
const SCREEN_LEFT =
  'M1285 205C1305 201 1340 201 1362 203C1382 208 1387 235 1387 268C1387 300 1382 328 1362 334C1335 336 1310 336 1284 333C1266 326 1259 300 1259 268C1259 235 1266 210 1285 205Z';

/**
 * `outline`: where to cut. Where a part borders the background it may be
 * generous, as the background is removed anyway.
 * `fill`: areas to paint over with the colours around them.
 */
const PARTS = {
  headFront: {
    shift: [FRONT, 0],
    outline: 'M55 90H325V349H55Z',
    fill: SCREEN_FRONT,
  },
  headRight: {
    shift: [0, 0],
    outline: 'M362 90H620V349H362Z',
    fill: SCREEN_RIGHT,
  },
  headLeft: {
    shift: [LEFT, 0],
    outline: 'M1248 90H1495V349H1248Z',
    fill: SCREEN_LEFT,
  },
  torsoFront: {
    shift: [FRONT, 0],
    outline:
      'M150 364C149 380 143.5 390 143 404C143.5 424 151 438 160 448C168 457 176 464 186 464C196 464 205 457 212 448C220 438 225.5 424 226 404C225.5 390 221 380 219 364Z',
    // The logo, and what the collar covers.
    fill: 'M161 393H227V417H161ZM140 355H230V372C222 377 210 378 201 378C198 383 193 385 186 385C180 385 174 383 171 378C160 378 150 376 140 372Z',
  },
  torsoSide: {
    shift: [0, 0],
    outline:
      'M469 364C467 380 463.5 390 463.5 404C464 422 468 434 475.5 440C485 445 494 453 501 461C504 463 507 464 510 464C520 463 528 456 533.5 449C540 440 544 425 544 404C544 390 541 378 537 364Z',
    // The logo, and what the collar and the near arm cover.
    fill: 'M498 393H546V417H498ZM455 355H545V374C540 377 537 377 533 377C530 382 526 385 520 385C513 385 508 382 506 378C495 378 485 377 478 376V386C478 396 474 402 468 406L455 412Z',
  },
  collarFront: {
    shift: [FRONT, 0],
    outline:
      'M147.5 363C148 358 157 355.5 166 354.5H203C212 355.5 221 358 221.5 363C221.5 368.5 212 373 199 374C198 378.5 193 381.5 186.5 381.5C180 381.5 175 378.5 174 374C160 373 148 368.5 147.5 363Z',
  },
  collarSide: {
    shift: [0, 0],
    outline:
      'M462 364C464 359 472 356 482 355H521C530 356 539.5 360 539.5 366C538.5 369.5 535 372 530.5 372.5C529 378 526 381 520.5 381C514 381 510.5 378.5 509.5 374C490 374 468 370 462 364Z',
  },
  thighFront: {
    shift: FRONT_LEG,
    outline:
      'M156.5 445C163 452 170 459 176 464C174.5 480 172.5 495 171 508C171 517 166 522 158.5 522C150 522 146 517 145.5 507C148 490 153 465 156.5 445Z',
  },
  thighSide: {
    shift: [0, 0],
    outline:
      'M477.5 442C487 447 495 455 499.5 464C497.5 480 494.5 495 492.5 508C493 517 488 522 481 522C474 522 470 517 466.5 509C469 490 475 465 477.5 442Z',
  },
  bootFront: {
    shift: FRONT_LEG,
    outline:
      'M142.5 508.5C144 508.5 145.5 510 146 512C148 520 152 523.5 158 523.5C165 523.5 169 519 171.5 512C172.5 509.5 175 509 176 512C178.5 530 180 555 180.5 590V606C176 611 165 613 150 613C135 613 123 611 117 607V597C118 590 121 581 125 569C131 553 137 530 140 513C140.5 510 141 508.5 142.5 508.5Z',
  },
  bootSide: {
    shift: [0, 0],
    outline:
      'M463 508.5C465 508.5 467 510 469 514C473 521 477 523.5 482.5 523.5C489 523.5 492.5 519 494 511C495 508.5 496.5 510 497 514C498 530 498.5 545 501 555C503 564 508 571 512 578C516 585 518 592 518.5 599V608C512 613 497 615.5 480 615.5C463 615.5 450 612 443 607V593C443.5 575 448 556 453 538C456 526 458.5 517 460 512C460.5 509.5 461.5 508.5 463 508.5Z',
  },
  forearm: {
    shift: [0, 0],
    outline: 'M428 422L459.5 427.5L461 456L466 462V500H415V436L428 436Z',
  },
};

const { data: picture, info } = await sharp(source)
  .flatten({ background: '#fff' })
  .removeAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const { width, height } = info;
const at = (x, y) => y * width + x;

/**
 * 0-255 for each pixel of the picture: how much of it is inside a path, made
 * `grow` pixels bigger all around.
 */
async function inside(d, grow = 0) {
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${d}" fill="#fff" stroke="#fff" stroke-width="${grow * 2}"/></svg>`,
    ),
  )
    .extractChannel('alpha')
    .raw()
    .toBuffer();
}

/** The near-white area around the poses, found from the corner inwards. */
function findBackground() {
  const found = new Uint8Array(width * height);
  const todo = [0];
  found[0] = 1;
  while (todo.length) {
    const i = todo.pop();
    const x = i % width;
    [i - width, i + width, x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1]
      .filter((n) => n >= 0 && n < found.length && !found[n])
      .forEach((n) => {
        if (Math.min(...picture.subarray(n * 3, n * 3 + 3)) < 246) return;
        found[n] = 1;
        todo.push(n);
      });
  }
  return found;
}

/** How solid a pixel is: soft edges, pulled 1px in so no white shows. */
function solidity(background) {
  const near = new Uint8Array(background.length);
  const solid = new Float32Array(background.length);
  const around = [
    -width - 1,
    -width,
    -width + 1,
    -1,
    0,
    1,
    width - 1,
    width,
    width + 1,
  ];
  for (let i = width + 1; i < near.length - width - 1; i += 1)
    near[i] = [0, -1, 1, -width, width].some((d) => background[i + d]) ? 1 : 0;
  for (let i = width + 1; i < near.length - width - 1; i += 1)
    solid[i] = around.reduce((sum, d) => sum + (near[i + d] ? 0 : 1), 0) / 9;
  return solid;
}

/** Spreads the colours around the `hole` smoothly into it, inside `shape`. */
function paintOver(pixels, shape, hole, box) {
  const cells = [];
  for (let { y } = box; y < box.y + box.h; y += 1)
    for (let { x } = box; x < box.x + box.w; x += 1) {
      const i = at(x, y);
      if (hole[i] > 0 && shape[i] > 127) cells.push(i);
    }
  const beside = cells.map((i) =>
    [i - 1, i + 1, i - width, i + width].filter((n) => shape[n] > 127),
  );
  for (let c = 0; c < 3; c += 1) {
    const value = new Float32Array(width * height);
    for (let i = 0; i < value.length; i += 1) value[i] = pixels[i * 3 + c];
    cells.forEach((i) => {
      value[i] = 235;
    });
    for (let round = 0; round < 3000; round += 1)
      cells.forEach((i, k) => {
        const mean =
          beside[k].reduce((sum, n) => sum + value[n], 0) / beside[k].length;
        value[i] += 1.9 * (mean - value[i]);
      });
    cells.forEach((i) => {
      pixels[i * 3 + c] = Math.round(Math.min(255, Math.max(0, value[i])));
    });
  }
}

function boundsOf(alpha) {
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  alpha.forEach((a, i) => {
    if (a < 8) return;
    const x = i % width;
    const y = Math.floor(i / width);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  });
  return { x: x0 - 1, y: y0 - 1, w: x1 - x0 + 3, h: y1 - y0 + 3 };
}

const solid = solidity(findBackground());
const placed = [];
let [penX, penY, rowHeight] = [0, 0, 0];

// One by one, as each part goes next to the one before.
// eslint-disable-next-line no-restricted-syntax
for (const [name, { shift, outline, fill }] of Object.entries(PARTS)) {
  const shape = await inside(outline);
  const alpha = shape.map((a, i) => Math.round(a * solid[i]));
  const box = boundsOf(alpha);
  const pixels = Buffer.from(picture);
  if (fill) paintOver(pixels, shape, await inside(fill, 3), box);

  const cut = Buffer.alloc(box.w * box.h * 4);
  for (let y = 0; y < box.h; y += 1)
    for (let x = 0; x < box.w; x += 1) {
      const from = at(box.x + x, box.y + y);
      const to = (y * box.w + x) * 4;
      pixels.copy(cut, to, from * 3, from * 3 + 3);
      cut[to + 3] = alpha[from];
    }
  const w = Math.round(box.w * SCALE);
  const h = Math.round(box.h * SCALE);
  const input = await sharp(cut, {
    raw: { width: box.w, height: box.h, channels: 4 },
  })
    .resize(w, h, { fit: 'fill' })
    .png()
    .toBuffer();

  if (penX + w > SHEET_WIDTH) {
    penX = 0;
    penY += rowHeight + GAP;
    rowHeight = 0;
  }
  placed.push({
    name,
    input,
    left: penX,
    top: penY,
    row: [penX, penY, w, h, box.x + shift[0], box.y + shift[1], box.w, box.h],
  });
  penX += w + GAP;
  rowHeight = Math.max(rowHeight, h);
}

const { size } = await sharp({
  create: {
    width: SHEET_WIDTH,
    height: penY + rowHeight,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite(placed.map(({ input, left, top }) => ({ input, left, top })))
  .webp({ quality: 86, alphaQuality: 95, effort: 6, smartSubsample: true })
  .toFile(path.join(root, 'public/mascot/max.webp'));

writeFileSync(
  path.join(root, 'src/pages/lib/mascot/sheet.ts'),
  `/**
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
${placed.map(({ name, row }) => `  ${name}: [${row.join(', ')}],`).join('\n')}
} as const satisfies Record<string, Part>;

export type PartName = keyof typeof PARTS;
`,
);

console.log(`max.webp: ${size} bytes, ${SHEET_WIDTH} x ${penY + rowHeight}`);
