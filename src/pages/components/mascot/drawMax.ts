import {
  GROUND,
  HIP,
  KNEE,
  MIDDLE,
  NECK,
  TALL,
  UPPER_ARM,
  frontOpacity,
  headsAt,
  sideOpacity,
  type Pose,
} from '@/pages/lib/mascot/pose';
import { PARTS, type PartName } from '@/pages/lib/mascot/sheet';
import { clamp, mix } from '@/pages/lib/mascot/world';

const SHEET_URL = '/mascot/max.webp';

/** Room around his feet, in body heights: for swinging limbs, dust, shadow. */
export const ROOM = { side: 0.9, up: 1.12, down: 0.9 };

/** Sharper than this can't be seen, and costs battery. */
const MAX_RATIO = 3;
/** The far arm and leg, when he is turned. */
const SHADE = 0.2;

/** Shoulders: near and far, facing the customer and turned. */
const SHOULDERS = {
  front: [459, 545],
  side: [465, 544],
  y: 377,
} as const;
const ELBOW = [446.5, 424] as const;
/** Hips: near and far, facing the customer and turned. */
const HIPS = { front: [482, 522], side: [487, 521] } as const;

/** Half widths and heights of an eye: around it, and of the hole in it. */
interface Eye {
  x: number;
  y: number;
  outer: readonly [number, number];
  inner: readonly [number, number];
}
interface Face {
  /** Left and right end of the screen, and how much each end is turned away. */
  left: number;
  right: number;
  leftTurn: number;
  rightTurn: number;
  eyes: readonly [Eye, Eye];
  mouth: { x: number; y: number; half: number };
}

/** Read from the picture, one for each head. */
const FACES: Record<'front' | 'right' | 'left', Face> = {
  front: {
    left: 405,
    right: 600,
    leftTurn: 0,
    rightTurn: 0,
    eyes: [
      { x: 465, y: 257, outer: [22, 22], inner: [11.5, 11.5] },
      { x: 551, y: 257, outer: [21, 22], inner: [11, 11.5] },
    ],
    mouth: { x: 509, y: 287, half: 20.5 },
  },
  right: {
    left: 459,
    right: 608,
    leftTurn: 0,
    rightTurn: 5,
    eyes: [
      { x: 514, y: 257, outer: [18, 22], inner: [9.3, 11.5] },
      { x: 578, y: 259, outer: [15, 21], inner: [7.7, 11.3] },
    ],
    mouth: { x: 547, y: 286.5, half: 15.5 },
  },
  left: {
    left: 404,
    right: 527,
    leftTurn: 5,
    rightTurn: 0,
    eyes: [
      { x: 428, y: 259, outer: [12.7, 20.7], inner: [6.7, 11] },
      { x: 482.5, y: 257.5, outer: [16, 21.7], inner: [8.2, 11.3] },
    ],
    mouth: { x: 454, y: 286.5, half: 14 },
  },
};

const mixEye = (a: Eye, b: Eye, t: number): Eye => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
  outer: [mix(a.outer[0], b.outer[0], t), mix(a.outer[1], b.outer[1], t)],
  inner: [mix(a.inner[0], b.inner[0], t), mix(a.inner[1], b.inner[1], t)],
});

/** The screen and the face slide across the head as he turns. */
function faceAt(yaw: number): Face {
  const a = FACES.front;
  const b = yaw < 0 ? FACES.left : FACES.right;
  const t = Math.abs(yaw);
  return {
    left: mix(a.left, b.left, t),
    right: mix(a.right, b.right, t),
    leftTurn: mix(a.leftTurn, b.leftTurn, t),
    rightTurn: mix(a.rightTurn, b.rightTurn, t),
    eyes: [mixEye(a.eyes[0], b.eyes[0], t), mixEye(a.eyes[1], b.eyes[1], t)],
    mouth: {
      x: mix(a.mouth.x, b.mouth.x, t),
      y: mix(a.mouth.y, b.mouth.y, t),
      half: mix(a.mouth.half, b.mouth.half, t),
    },
  };
}

/** Downloads the picture with his parts. */
export async function loadMax(): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = SHEET_URL;
  await image.decode();
  return image;
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Cuts one part out of the sheet, close to the size it is drawn at. Halving it
 * step by step keeps it smooth: browsers shrink roughly in one go.
 */
function cutPart(sheet: CanvasImageSource, name: PartName, scale: number) {
  const [x, y, width, height, , , fullWidth] = PARTS[name];
  const target = Math.min(width, fullWidth * scale);
  let part = newCanvas(width, height);
  part.ctx.drawImage(sheet, x, y, width, height, 0, 0, width, height);
  while (part.canvas.width > target * 1.01) {
    const next = Math.max(target, part.canvas.width / 2);
    const smaller = newCanvas(next, (next * height) / width);
    const { width: w, height: h } = smaller.canvas;
    smaller.ctx.drawImage(part.canvas, 0, 0, w, h);
    if (w >= part.canvas.width) break;
    part = smaller;
  }
  return part.canvas;
}

function shaded(part: HTMLCanvasElement) {
  const { canvas, ctx } = newCanvas(part.width, part.height);
  ctx.drawImage(part, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = `rgba(0, 0, 0, ${SHADE})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Draws Max on his own small canvas, and moves that canvas to where he is on
 * the screen. The canvas has to be in a layer that covers the screen, at its
 * top left corner. Use it like this:
 *
 *   const pose = new Pose(brain.body);
 *   const painter = new MaxPainter(canvas, await loadMax(), height, ratio);
 *   // every frame, after `brain.advance(seconds)`
 *   pose.update(seconds);
 *   painter.draw(pose);
 *
 * Make a new one when his height or the screen's pixel ratio changes.
 */
export class MaxPainter {
  private readonly canvas: HTMLCanvasElement;

  private readonly ctx: CanvasRenderingContext2D;

  private readonly size: number;

  private readonly ratio: number;

  private readonly parts = new Map<PartName, HTMLCanvasElement>();

  private readonly shadedParts = new Map<PartName, HTMLCanvasElement>();

  private readonly sleeve: CanvasGradient;

  private readonly glass: CanvasGradient;

  constructor(
    canvas: HTMLCanvasElement,
    sheet: CanvasImageSource,
    size: number,
    ratio: number,
  ) {
    this.canvas = canvas;
    this.size = size;
    this.ratio = clamp(ratio || 1, 1, MAX_RATIO);
    const width = Math.ceil(2 * ROOM.side * size);
    const height = Math.ceil((ROOM.up + ROOM.down) * size);
    canvas.width = Math.round(width * this.ratio);
    canvas.height = Math.round(height * this.ratio);
    canvas.style.width = `${canvas.width / this.ratio}px`;
    canvas.style.height = `${canvas.height / this.ratio}px`;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.imageSmoothingQuality = 'high';

    // A bit larger than drawn, as most parts are drawn at an angle.
    const scale = (1.4 * size * this.ratio) / TALL;
    (Object.keys(PARTS) as PartName[]).forEach((name) => {
      const part = cutPart(sheet, name, scale);
      this.parts.set(name, part);
      this.shadedParts.set(name, shaded(part));
    });

    this.sleeve = this.ctx.createLinearGradient(-12.5, 0, 12.5, 0);
    this.sleeve.addColorStop(0, '#0a49c4');
    this.sleeve.addColorStop(0.25, '#0b62e6');
    this.sleeve.addColorStop(0.42, '#3fb0ff');
    this.sleeve.addColorStop(0.6, '#0a58d8');
    this.sleeve.addColorStop(1, '#0632a0');
    this.glass = this.ctx.createLinearGradient(410, 205, 450, 290);
    this.glass.addColorStop(0, '#3c3c40');
    this.glass.addColorStop(0.5, '#141416');
    this.glass.addColorStop(1, '#000');
  }

  draw(pose: Pose) {
    const { canvas, ctx, size, ratio } = this;
    const { body } = pose;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (body.state === 'away') return;

    // The canvas moves in whole pixels, to stay sharp; the rest is drawn.
    const left = Math.floor((body.x - ROOM.side * size) * ratio);
    const top = Math.floor((body.y - ROOM.up * size) * ratio);
    canvas.style.transform = `translate(${left / ratio}px, ${top / ratio}px)`;
    ctx.setTransform(ratio, 0, 0, ratio, -left, -top);
    this.drawShadow(pose);
    this.drawPuffs(pose);

    // From here on in the puppet's own measures, with his feet at (x, y).
    const scale = size / TALL;
    ctx.translate(body.x, body.y);
    ctx.scale(scale * pose.squash.x, scale * pose.squash.y);
    ctx.translate(-MIDDLE, pose.down - GROUND);
    this.drawBody(pose);
    this.drawHead(pose);
  }

  /* ---------- On the ground ---------- */

  private drawShadow({ body, shadow }: Pose) {
    const { ctx, size } = this;
    const { below, size: scale } = shadow;
    // Gone before it would be cut off by the end of the canvas.
    const fade = clamp((ROOM.down - 0.1 - below) / 0.4, 0, 1);
    if (!fade) return;
    ctx.globalAlpha = 0.2 * scale * fade;
    ctx.fillStyle = '#20166e';
    ctx.beginPath();
    ctx.ellipse(
      body.x,
      body.y + below * size - 0.01 * size,
      0.2 * size * scale,
      0.036 * size * scale,
      0,
      0,
      2 * Math.PI,
    );
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawPuffs({ body, puffs }: Pose) {
    const { ctx, size } = this;
    ctx.fillStyle = '#b9c1dc';
    puffs.forEach(({ age, reach, rise, surface, from }) => {
      const eased = 1 - (1 - age) ** 2;
      const x = surface.left + from + reach * size * eased;
      const y = surface.top - (0.035 + rise * eased) * size;
      const edge = Math.min(
        ROOM.down - (y - body.y) / size,
        ROOM.side - Math.abs(x - body.x) / size,
      );
      ctx.globalAlpha = 0.9 * (1 - eased) * clamp(edge / 0.25 - 0.3, 0, 1);
      ctx.beginPath();
      ctx.arc(x, y, 0.041 * size * mix(0.6, 1.3, eased), 0, 2 * Math.PI);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  /* ---------- The puppet ---------- */

  /** Draws in a turned, moved or mirrored space, and comes back from it. */
  private within(change: () => void, draw: () => void) {
    this.ctx.save();
    change();
    draw();
    this.ctx.restore();
  }

  private turn(degrees: number, x: number, y: number) {
    const { ctx } = this;
    ctx.translate(x, y);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.translate(-x, -y);
  }

  private part(name: PartName, opacity = 1, shade = 0) {
    const { ctx } = this;
    if (opacity <= 0) return;
    const [, , , , x, y, width, height] = PARTS[name];
    ctx.globalAlpha = opacity;
    ctx.drawImage(this.parts.get(name)!, x, y, width, height);
    if (shade > 0) {
      ctx.globalAlpha = opacity * shade;
      ctx.drawImage(this.shadedParts.get(name)!, x, y, width, height);
    }
    ctx.globalAlpha = 1;
  }

  /** Fills the current path, darker on the far side. */
  private fill(color: string | CanvasGradient, shade = 0) {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.fill();
    if (!shade) return;
    ctx.fillStyle = `rgba(0, 0, 0, ${SHADE * shade})`;
    ctx.fill();
  }

  private drawBody(pose: Pose) {
    const { ctx } = this;
    const { yaw } = pose;
    const side = sideOpacity(yaw);
    const front = frontOpacity(yaw);
    this.within(
      () => {
        this.turn(pose.hang, NECK[0], NECK[1]);
        if (yaw < 0) {
          ctx.translate(2 * MIDDLE, 0);
          ctx.scale(-1, 1);
        }
      },
      () => {
        this.drawArm(pose, 1);
        this.drawLeg(pose, 1);
        this.drawLeg(pose, 0);
        ctx.beginPath();
        ctx.rect(483, 335, 38, 32);
        this.fill('#08309c');
        this.part('torsoSide', side);
        this.part('torsoFront', front);
        this.drawArm(pose, 0);
        this.part('collarSide', side);
        this.part('collarFront', front);
      },
    );
  }

  private drawLeg({ yaw, legs }: Pose, i: 0 | 1) {
    const { ctx } = this;
    const turned = Math.abs(yaw);
    const { hip, knee, up } = legs[i];
    const shade = i * turned;
    // Two boots of different shape look torn, so they change over quickly.
    const side = clamp((turned - 0.42) * 12, 0, 1);
    const front = clamp((0.58 - turned) * 12, 0, 1);
    const both = (sidePart: PartName, frontPart: PartName) => {
      this.part(sidePart, side, shade);
      this.within(
        () => {
          if (i === 0) return;
          ctx.translate(2 * HIP[0], 0);
          ctx.scale(-1, 1);
        },
        () => this.part(frontPart, front, shade),
      );
    };
    // The front leg is not quite straight, so its mirror image has its knee
    // somewhere else.
    const kneeX =
      i === 0 ? KNEE[0] : mix(2 * HIP[0] - KNEE[0], KNEE[0], turned);
    this.within(
      () => {
        ctx.translate(mix(HIPS.front[i], HIPS.side[i], turned) - HIP[0], 0);
        this.turn(hip, HIP[0], HIP[1]);
      },
      () => {
        const short = 1 - up / (KNEE[1] - HIP[1]);
        ctx.beginPath();
        ctx.arc(HIP[0], HIP[1], 13, 0, 2 * Math.PI);
        ctx.arc(kneeX, KNEE[1] - 5 - up, 13, 0, 2 * Math.PI);
        this.fill('#0a45c4', shade);
        this.within(
          () => {
            ctx.translate(0, HIP[1]);
            ctx.scale(1, short);
            ctx.translate(0, -HIP[1]);
          },
          () => both('thighSide', 'thighFront'),
        );
        this.within(
          () => {
            ctx.translate(0, -up);
            this.turn(knee, kneeX, KNEE[1]);
          },
          () => {
            both('bootSide', 'bootFront');
          },
        );
      },
    );
  }

  private drawArm({ yaw, arms }: Pose, i: 0 | 1) {
    const { ctx } = this;
    const turned = Math.abs(yaw);
    const { shoulder, elbow } = arms[i];
    const shade = i * turned;
    this.within(
      () => {
        ctx.translate(
          mix(SHOULDERS.front[i], SHOULDERS.side[i], turned),
          SHOULDERS.y,
        );
        ctx.rotate((shoulder * Math.PI) / 180);
      },
      () => {
        ctx.beginPath();
        ctx.arc(0, 0, 12.5, Math.PI, 0);
        ctx.lineTo(12.5, UPPER_ARM);
        ctx.arc(0, UPPER_ARM, 12.5, 0, Math.PI);
        ctx.closePath();
        this.fill(this.sleeve, shade);
        ctx.translate(0, UPPER_ARM);
        ctx.rotate((-elbow * Math.PI) / 180);
        // The far arm is the near one mirrored, as in the picture.
        if (i === 1) ctx.scale(-1, 1);
        ctx.translate(-ELBOW[0], -ELBOW[1]);
        this.part('forearm', 1, shade);
      },
    );
  }

  /** Not mirrored when he faces left: the pom-pom would change sides. */
  private drawHead(pose: Pose) {
    const { ctx } = this;
    const { x, y, angle } = pose.head;
    this.within(
      () => {
        ctx.translate(x, y);
        this.turn(angle, NECK[0], NECK[1]);
      },
      () => {
        headsAt(pose.yaw).forEach(({ part, opacity }) =>
          this.part(part, opacity),
        );
        this.drawFace(pose);
      },
    );
  }

  private drawFace({ yaw, face }: Pose) {
    const { ctx } = this;
    const { left, right, leftTurn, rightTurn, eyes, mouth } = faceAt(yaw);
    this.screenPath(left, right, leftTurn, rightTurn);
    ctx.save();
    ctx.translate(left - FACES.front.left, 0);
    this.fill(this.glass);
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#cfcfd6';
    ctx.stroke();

    eyes.forEach((eye) => {
      const x = eye.x + face.x;
      const y = eye.y + face.y;
      const tall = face.open * face.size;
      const ring = (grow: number, [rx, ry]: readonly [number, number]) =>
        ctx.ellipse(
          x,
          y,
          rx * face.size + grow,
          ry * tall + grow,
          0,
          0,
          2 * Math.PI,
        );
      this.glow((grow) => ring(grow, eye.outer));
      ctx.beginPath();
      ring(0, eye.outer);
      this.fill('#9af4ff');
      ctx.beginPath();
      ring(0, eye.inner);
      this.fill('#04294f');
    });

    const x = mouth.x + face.x;
    const y = mouth.y + face.y * 0.6;
    const { half } = mouth;
    if (face.surprised) {
      const o = (grow: number) =>
        ctx.ellipse(x, y + 9, 9 + grow, 11 + grow, 0, 0, 2 * Math.PI);
      this.glow(o);
      ctx.beginPath();
      o(0);
    } else {
      const smile = (grow: number) => {
        const w = half + grow;
        const t = y - grow;
        const b = y + 20.5 + grow;
        ctx.moveTo(x - w + 3, t);
        ctx.lineTo(x + w - 3, t);
        ctx.quadraticCurveTo(x + w, t, x + w, t + 4);
        ctx.bezierCurveTo(x + w - 2, b - 5, x + w * 0.45, b, x, b);
        ctx.bezierCurveTo(x - w * 0.45, b, x - w + 2, b - 5, x - w, t + 4);
        ctx.quadraticCurveTo(x - w, t, x - w + 3, t);
      };
      this.glow(smile);
      ctx.beginPath();
      smile(0);
    }
    this.fill('#9af4ff');
  }

  /** The blue light around the eyes and the mouth. */
  private glow(path: (grow: number) => void) {
    const { ctx } = this;
    [7, 3].forEach((grow) => {
      ctx.beginPath();
      path(grow);
      this.fill('rgba(10, 100, 255, 0.35)');
    });
  }

  private screenPath(
    left: number,
    right: number,
    leftTurn: number,
    rightTurn: number,
  ) {
    const { ctx } = this;
    const [top, bottom, middle, corner] = [204.5, 333, 268, 36];
    // The end that is turned away is a little less tall.
    const [tl, bl] = [top + leftTurn, bottom - leftTurn];
    const [tr, br] = [top + rightTurn, bottom - rightTurn];
    ctx.beginPath();
    ctx.moveTo(left + corner, tl);
    ctx.quadraticCurveTo(mix(left, right, 0.5), top - 1, right - corner, tr);
    ctx.quadraticCurveTo(right - 4, tr + 3, right - 1, tr + corner);
    ctx.quadraticCurveTo(right + 1, middle, right - 2, br - corner);
    ctx.quadraticCurveTo(right - 6, br - 1, right - corner - 4, br);
    ctx.quadraticCurveTo(mix(left, right, 0.5), bottom, left + corner + 4, bl);
    ctx.quadraticCurveTo(left + 6, bl - 1, left + 2, bl - corner);
    ctx.quadraticCurveTo(left - 1, middle, left + 1, tl + corner);
    ctx.quadraticCurveTo(left + 4, tl + 3, left + corner, tl);
    ctx.closePath();
  }
}
