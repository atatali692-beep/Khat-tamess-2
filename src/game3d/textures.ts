import * as THREE from 'three';
import { MapId } from '../game/types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TextureBundle {
  stoneRed: THREE.CanvasTexture;
  stoneBlue: THREE.CanvasTexture;
  stoneNeutral: THREE.CanvasTexture;
  stoneBump: THREE.CanvasTexture;
  helipadRed: THREE.CanvasTexture;
  helipadBlue: THREE.CanvasTexture;
  armorRed: THREE.CanvasTexture;
  armorBlue: THREE.CanvasTexture;
  armorBump: THREE.CanvasTexture;
  sandbag: THREE.CanvasTexture;
  sandbagBump: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  courtyard: THREE.CanvasTexture;
  road: THREE.CanvasTexture;
  roadMaps: Record<MapId, THREE.CanvasTexture>;
  roadBumps: Record<MapId, THREE.CanvasTexture>;
  smokePuff: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  craterDecal: THREE.CanvasTexture;
  rotorDisc: THREE.CanvasTexture;
  runway: THREE.CanvasTexture;
  groundMaps: Record<MapId, THREE.CanvasTexture>;
  groundBump: THREE.CanvasTexture;
  dispose: () => void;
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function makeStoneCanvas(
  seed: number,
  baseHex: [number, number, number],
  accentHex: [number, number, number],
  isBump: boolean
): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(seed);

  ctx.fillStyle = isBump
    ? '#1a1a1a'
    : `rgb(${Math.round(baseHex[0] * 0.42)}, ${Math.round(baseHex[1] * 0.42)}, ${Math.round(baseHex[2] * 0.42)})`;
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const rowH = size / rows;
  const mortar = 5;

  for (let r = 0; r < rows; r++) {
    const cols = 4 + (r % 2);
    const offset = r % 2 === 0 ? 0 : size / (cols * 2);
    const colW = size / cols;

    for (let i = -1; i <= cols; i++) {
      const bx = i * colW + offset + mortar * 0.5;
      const by = r * rowH + mortar * 0.5;
      const bw = colW - mortar;
      const bh = rowH - mortar;

      const shade = 0.78 + rand() * 0.4;
      const isTrimRow = !isBump && (r === 1 || r === 5);
      if (isBump) {
        const v = Math.round(140 + rand() * 90);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
      } else if (isTrimRow && rand() < 0.88) {
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(accentHex[0] * (0.85 + rand() * 0.2)))},${Math.min(
          255,
          Math.round(accentHex[1] * (0.85 + rand() * 0.2))
        )},${Math.min(255, Math.round(accentHex[2] * (0.85 + rand() * 0.2)))})`;
      } else {
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(baseHex[0] * shade))},${Math.min(
          255,
          Math.round(baseHex[1] * shade)
        )},${Math.min(255, Math.round(baseHex[2] * shade))})`;
      }
      ctx.fillRect(bx, by, bw, bh);

      // Chiseled granite pits & weathering
      for (let s = 0; s < 48; s++) {
        const sx = bx + rand() * bw;
        const sy = by + rand() * bh;
        ctx.fillStyle = rand() < 0.52 ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.09)';
        ctx.fillRect(sx, sy, 2 + rand() * 6, 1 + rand() * 4);
      }

      // 3D bevel highlight & shadow edges
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx + 1, by + bh - 1);
      ctx.lineTo(bx + 1, by + 1);
      ctx.lineTo(bx + bw - 1, by + 1);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.moveTo(bx + bw - 1, by + 1);
      ctx.lineTo(bx + bw - 1, by + bh - 1);
      ctx.lineTo(bx + 1, by + bh - 1);
      ctx.stroke();
    }
  }

  return c;
}

function makeArmorCanvas(
  seed: number,
  primary: [number, number, number],
  camoA: [number, number, number],
  camoB: [number, number, number],
  isBump: boolean
): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(seed);

  ctx.fillStyle = isBump ? '#808080' : `rgb(${primary[0]},${primary[1]},${primary[2]})`;
  ctx.fillRect(0, 0, size, size);

  if (!isBump) {
    // Tactical digital/angular camo patches
    for (let i = 0; i < 28; i++) {
      const col = rand() < 0.55 ? camoA : camoB;
      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.65)`;
      const x = rand() * size;
      const y = rand() * size;
      const w = 18 + rand() * 58;
      const h = 14 + rand() * 44;
      ctx.fillRect(x, y, w, h);
    }
    // Subtle weathering streaks
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
      ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 6, 1 + rand() * 2);
    }
  }

  // Welded armor panel seams & rivets
  ctx.strokeStyle = isBump ? '#404040' : 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  for (let p = 64; p < size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  ctx.fillStyle = isBump ? '#d4d4d4' : 'rgba(255,255,255,0.22)';
  for (let x = 8; x < size; x += 64) {
    for (let y = 8; y < size; y += 16) {
      ctx.fillRect(x, y, 3, 3);
      ctx.fillRect(x + 48, y, 3, 3);
    }
  }
  return c;
}

function makeHelipadCanvas(teamColor: string, accentColor: string): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(teamColor === '#dc2626' ? 77 : 99);

  // Dark weathered concrete apron
  ctx.fillStyle = '#3d4248';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 50 + Math.floor(rand() * 38);
    ctx.fillStyle = `rgba(${v},${v},${v + 3},0.35)`;
    ctx.fillRect(x, y, 2 + rand() * 3, 2 + rand() * 3);
  }

  // Concrete expansion joints
  ctx.strokeStyle = 'rgba(18,20,24,0.58)';
  ctx.lineWidth = 4;
  for (let g = 1; g < 4; g++) {
    const pos = (size / 4) * g;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  // Yellow dashed hazard border
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 14;
  ctx.strokeRect(22, 22, size - 44, size - 44);

  // Faction corner chevrons
  ctx.fillStyle = teamColor;
  const len = 74;
  ctx.fillRect(22, 22, len, 14);
  ctx.fillRect(22, 22, 14, len);
  ctx.fillRect(size - 22 - len, 22, len, 14);
  ctx.fillRect(size - 36, 22, 14, len);
  ctx.fillRect(22, size - 36, len, 14);
  ctx.fillRect(22, size - 22 - len, 14, len);
  ctx.fillRect(size - 22 - len, size - 36, len, 14);
  ctx.fillRect(size - 36, size - 22 - len, 14, len);

  // Double Aiming Circle
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 174, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 148, 0, Math.PI * 2);
  ctx.stroke();

  // Giant Crisp White 'H'
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(160, 128, 44, 256);
  ctx.fillRect(308, 128, 44, 256);
  ctx.fillRect(160, 234, 192, 46);

  // Rotor blast & oil grime
  const grime = ctx.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, 145);
  grime.addColorStop(0, 'rgba(14,14,16,0.38)');
  grime.addColorStop(1, 'rgba(14,14,16,0)');
  ctx.fillStyle = grime;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 145, 0, Math.PI * 2);
  ctx.fill();

  return c;
}

function makeGroundCanvas(
  seed: number,
  palette: [[number, number, number], [number, number, number], [number, number, number]],
  isBump = false
): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(seed);

  const [c0, c1, c2] = palette;
  ctx.fillStyle = isBump ? '#808080' : `rgb(${c0[0]},${c0[1]},${c0[2]})`;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 480; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 14 + rand() * 52;
    const col = rand() < 0.5 ? c1 : c2;
    const g = ctx.createRadialGradient(x, y, 2, x, y, rad);
    if (isBump) {
      const v = rand() < 0.5 ? 170 : 88;
      g.addColorStop(0, `rgba(${v},${v},${v},0.36)`);
      g.addColorStop(1, 'rgba(128,128,128,0)');
    } else {
      g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},0.36)`);
      g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 6000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 3;
    const h = 1 + rand() * 5;
    if (isBump) {
      const v = 86 + Math.floor(rand() * 96);
      ctx.fillStyle = `rgba(${v},${v},${v},0.3)`;
    } else {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.09)';
    }
    ctx.fillRect(x, y, w, h);
  }
  return c;
}

/**
 * Road canvas oriented so U = length along road (left->right) and V = road width (top->bottom)!
 * Matches PlaneGeometry(roadLen, roadW) with zero weird rotation needed!
/**
 * 4 Luxury Biome-Specific Horizontal Military Roads (UV U = length, V = width)
 * - valley : Royal Cobblestone Causeway (limestone curbs, mossy shoulders, brass lane studs)
 * - desert : Fortified PSP Steel-Plank Track (rammed golden sand, pierced steel mats, amber berm reflectors)
 * - urban  : Imperial Grand Boulevard (cracked granite slabs, paved median, worn crosswalk markings)
 * - winter : Arctic Armored Concrete Highway (heated dark tire tracks, plowed snowbanks, hazard markers)
 */
function makeRoadCanvasHorizontal(mapId: MapId = 'valley', isBump = false): HTMLCanvasElement {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(mapId === 'desert' ? 424 : mapId === 'urban' ? 434 : mapId === 'winter' ? 444 : 414);

  if (mapId === 'valley') {
    // Royal Cobblestone Causeway
    ctx.fillStyle = isBump ? '#525252' : '#5e5b52';
    ctx.fillRect(0, 0, w, h);

    const rowH = 18;
    for (let y = 26; y < h - 26; y += rowH) {
      const offset = ((y / rowH) | 0) % 2 === 0 ? 0 : 14;
      for (let x = -offset; x < w; x += 28) {
        const shade = Math.floor(rand() * 34);
        ctx.fillStyle = isBump
          ? `rgb(${120 + shade},${120 + shade},${120 + shade})`
          : `rgb(${84 + shade},${82 + shade},${72 + Math.floor(shade * 0.7)})`;
        ctx.fillRect(x + 2, y + 2, 24, rowH - 4);
      }
    }
    // Carved limestone curbs
    ctx.fillStyle = isBump ? '#eaeaea' : '#b7af9a';
    ctx.fillRect(0, 20, w, 10);
    ctx.fillRect(0, h - 30, w, 10);
    if (!isBump) {
      // Mossy drainage shoulders
      const topMoss = ctx.createLinearGradient(0, 0, 0, 24);
      topMoss.addColorStop(0, 'rgba(66,86,44,0.96)');
      topMoss.addColorStop(1, 'rgba(66,86,44,0.0)');
      ctx.fillStyle = topMoss;
      ctx.fillRect(0, 0, w, 24);
      const botMoss = ctx.createLinearGradient(0, h - 24, 0, h);
      botMoss.addColorStop(0, 'rgba(66,86,44,0.0)');
      botMoss.addColorStop(1, 'rgba(66,86,44,0.96)');
      ctx.fillStyle = botMoss;
      ctx.fillRect(0, h - 24, w, 24);
      // Warm brass centerline studs
      ctx.fillStyle = '#d4aa55';
      for (let x = 24; x < w; x += 64) {
        ctx.fillRect(x, h / 2 - 4, 18, 8);
      }
    }
  } else if (mapId === 'desert') {
    // Fortified Sandstone & Perforated Steel-Plank Track (PSP)
    ctx.fillStyle = isBump ? '#787878' : '#b89463';
    ctx.fillRect(0, 0, w, h);

    // Sand drift grain
    for (let i = 0; i < 3800; i++) {
      const v = Math.floor(rand() * 38);
      ctx.fillStyle = isBump ? `rgba(${110 + v},${110 + v},${110 + v},0.35)` : `rgba(${176 + v},${138 + v},${92 + Math.floor(v * 0.6)},0.4)`;
      ctx.fillRect(rand() * w, rand() * h, 3, 2);
    }
    // Dual Perforated Steel-Plank armored vehicle tracks
    for (const trackY of [48, h - 104]) {
      ctx.fillStyle = isBump ? '#b0b0b0' : '#6f6556';
      ctx.fillRect(0, trackY, w, 56);
      for (let px = 0; px < w; px += 32) {
        ctx.strokeStyle = isBump ? '#383838' : 'rgba(30,24,18,0.48)';
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 1, trackY + 2, 30, 52);
        // Pierced drainage holes
        ctx.fillStyle = isBump ? '#202020' : '#8a6f4b';
        for (let hy = trackY + 12; hy < trackY + 48; hy += 16) {
          ctx.beginPath();
          ctx.arc(px + 10, hy, 3.2, 0, Math.PI * 2);
          ctx.arc(px + 22, hy, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (!isBump) {
      // Tactical amber chevron markers down the sandy median
      ctx.fillStyle = 'rgba(245,180,60,0.82)';
      for (let x = 32; x < w; x += 96) {
        ctx.fillRect(x, h / 2 - 4, 34, 8);
      }
      // Subtle earthen berm shade at outer edges
      const topBerm = ctx.createLinearGradient(0, 0, 0, 28);
      topBerm.addColorStop(0, 'rgba(130,96,58,0.92)');
      topBerm.addColorStop(1, 'rgba(130,96,58,0)');
      ctx.fillStyle = topBerm;
      ctx.fillRect(0, 0, w, 28);
      const botBerm = ctx.createLinearGradient(0, h - 28, 0, h);
      botBerm.addColorStop(0, 'rgba(130,96,58,0)');
      botBerm.addColorStop(1, 'rgba(130,96,58,0.92)');
      ctx.fillStyle = botBerm;
      ctx.fillRect(0, h - 28, w, 28);
    }
  } else if (mapId === 'urban') {
    // Imperial Grand Boulevard (Granite Sidewalks + Concrete Slabs + Raised Median)
    ctx.fillStyle = isBump ? '#767676' : '#4a4e52';
    ctx.fillRect(0, 0, w, h);

    // Granite slabs aggregate
    for (let i = 0; i < 3400; i++) {
      const v = 64 + Math.floor(rand() * 34);
      ctx.fillStyle = isBump ? `rgba(${100 + Math.floor(rand() * 40)},${100 + Math.floor(rand() * 40)},${100 + Math.floor(rand() * 40)},0.32)` : `rgba(${v},${v},${v + 2},0.3)`;
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
    // Expansion joints
    ctx.strokeStyle = isBump ? '#2e2e2e' : 'rgba(20,22,25,0.45)';
    ctx.lineWidth = 3;
    for (let x = 0; x < w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 28);
      ctx.lineTo(x, h - 28);
      ctx.stroke();
    }
    // Wide granite sidewalks along both flanks
    ctx.fillStyle = isBump ? '#e0e0e0' : '#8e908d';
    ctx.fillRect(0, 0, w, 28);
    ctx.fillRect(0, h - 28, w, 28);
    // Stone median divider
    ctx.fillStyle = isBump ? '#dcdcdc' : '#9c9e99';
    ctx.fillRect(0, h / 2 - 8, w, 16);
    if (!isBump) {
      // Elegant double gold boulevard stripe
      ctx.fillStyle = 'rgba(235,198,96,0.75)';
      ctx.fillRect(0, h / 2 - 12, w, 3);
      ctx.fillRect(0, h / 2 + 9, w, 3);
      // Sidewalk seam lines
      ctx.strokeStyle = 'rgba(30,32,34,0.42)';
      ctx.lineWidth = 2;
      for (let x = 0; x < w; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 28);
        ctx.moveTo(x, h - 28);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      // Faint battle weathering cracks
      ctx.strokeStyle = 'rgba(20,22,24,0.52)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        let cx = rand() * w;
        let cy = 38 + rand() * (h - 76);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let k = 0; k < 4; k++) {
          cx += (rand() - 0.5) * 26;
          cy += (rand() - 0.5) * 18;
          ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }
    }
  } else {
    // winter — Arctic Armored Concrete Highway (heated tire tracks, plowed snowbanks, orange poles)
    ctx.fillStyle = isBump ? '#7c7c7c' : '#586978';
    ctx.fillRect(0, 0, w, h);

    // Frosty concrete speckle
    for (let i = 0; i < 3600; i++) {
      const v = 90 + Math.floor(rand() * 58);
      ctx.fillStyle = isBump ? `rgba(${105 + Math.floor(rand() * 45)},${105 + Math.floor(rand() * 45)},${105 + Math.floor(rand() * 45)},0.3)` : `rgba(${v},${v + 12},${v + 24},0.34)`;
      ctx.fillRect(rand() * w, rand() * h, 3, 2);
    }
    // Dark melted tire tracks along both lanes
    if (!isBump) {
      ctx.fillStyle = 'rgba(28,36,44,0.52)';
      ctx.fillRect(0, 62, w, 26);
      ctx.fillRect(0, h - 88, w, 26);
    }
    // Plowed snowbanks along top & bottom shoulders
    ctx.fillStyle = isBump ? '#f2f2f2' : '#d7e6f2';
    ctx.fillRect(0, 0, w, 30);
    ctx.fillRect(0, h - 30, w, 30);
    if (!isBump) {
      // Crisp ice-blue & high-vis amber centerline dashes
      ctx.fillStyle = 'rgba(255,190,72,0.88)';
      ctx.fillRect(28, h / 2 - 4, 145, 8);
      ctx.fillRect(280, h / 2 - 4, 145, 8);
      // Orange arctic reflector markers embedded in snowbanks
      ctx.fillStyle = '#fb923c';
      for (let x = 24; x < w; x += 84) {
        ctx.fillRect(x, 22, 8, 8);
        ctx.fillRect(x, h - 30, 8, 8);
      }
    }
  }

  return c;
}

function makeConcreteCanvas(withGrid = false): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(withGrid ? 618 : 616);

  ctx.fillStyle = withGrid ? '#62666b' : '#73767a';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2200; i++) {
    const v = 80 + Math.floor(rand() * 48);
    ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.fillRect(rand() * size, rand() * size, 3, 3);
  }

  ctx.strokeStyle = 'rgba(28,30,34,0.42)';
  ctx.lineWidth = withGrid ? 4 : 3;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  if (withGrid) {
    ctx.beginPath();
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.stroke();
  }
  return c;
}

function makeSandbagCanvas(isBump: boolean): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(808);

  ctx.fillStyle = isBump ? '#404040' : '#948361';
  ctx.fillRect(0, 0, size, size);

  const rows = 5;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const cols = 3;
    const cw = size / cols;
    const off = (r % 2) * (cw * 0.5);
    for (let i = -1; i <= cols; i++) {
      const cx = i * cw + off + cw * 0.5;
      const cy = r * rh + rh * 0.5;
      const grad = ctx.createRadialGradient(cx, cy - 4, 4, cx, cy, cw * 0.52);
      if (isBump) {
        grad.addColorStop(0, '#f0f0f0');
        grad.addColorStop(1, '#303030');
      } else {
        const s = 0.88 + rand() * 0.22;
        grad.addColorStop(0, `rgb(${Math.round(182 * s)},${Math.round(163 * s)},${Math.round(123 * s)})`);
        grad.addColorStop(1, `rgb(${Math.round(105 * s)},${Math.round(92 * s)},${Math.round(67 * s)})`);
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.48, rh * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

function makeSoftPuffCanvas(): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(240,240,240,0.72)');
  g.addColorStop(0.8, 'rgba(200,200,200,0.18)');
  g.addColorStop(1, 'rgba(200,200,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function makeGlowCanvas(): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,220,140,0.9)');
  g.addColorStop(0.6, 'rgba(255,110,30,0.32)');
  g.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function makeCraterCanvas(): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(12,10,8,0.92)');
  g.addColorStop(0.42, 'rgba(34,28,22,0.78)');
  g.addColorStop(0.72, 'rgba(80,66,48,0.32)');
  g.addColorStop(1, 'rgba(80,66,48,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function makeRotorDiscCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  // Concentric rotor swirl + subtle blurred blade streaks
  const g = ctx.createRadialGradient(cx, cy, 18, cx, cy, 124);
  g.addColorStop(0, 'rgba(20,24,28,0.05)');
  g.addColorStop(0.25, 'rgba(20,24,28,0.38)');
  g.addColorStop(0.84, 'rgba(18,22,26,0.48)');
  g.addColorStop(0.95, 'rgba(220,228,236,0.28)');
  g.addColorStop(1, 'rgba(20,24,28,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 4; i++) {
    const a0 = (i * Math.PI) / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a0);
    const streak = ctx.createLinearGradient(0, -18, 0, 18);
    streak.addColorStop(0, 'rgba(15,18,22,0)');
    streak.addColorStop(0.5, 'rgba(15,18,22,0.52)');
    streak.addColorStop(1, 'rgba(15,18,22,0)');
    ctx.fillStyle = streak;
    ctx.fillRect(20, -18, 102, 36);
    ctx.restore();
  }
  return c;
}

function makeRunwayCanvas(): HTMLCanvasElement {
  const w = 1024;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(909);

  // Dark weathered tarmac
  ctx.fillStyle = '#25282c';
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 9000; i++) {
    const v = 32 + Math.floor(rand() * 28);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 3, 2);
  }

  // Rubber touchdown skid marks
  ctx.fillStyle = 'rgba(10,10,12,0.34)';
  ctx.fillRect(90, 56, 220, 44);
  ctx.fillRect(90, h - 100, 220, 44);
  ctx.fillRect(w - 310, 56, 220, 44);
  ctx.fillRect(w - 310, h - 100, 220, 44);

  // Solid side edge lines
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(16, 16, w - 32, 7);
  ctx.fillRect(16, h - 23, w - 32, 7);

  // Threshold piano keys on both ends
  for (let i = 0; i < 6; i++) {
    const y = 34 + i * 32;
    ctx.fillRect(28, y, 52, 16);
    ctx.fillRect(w - 80, y, 52, 16);
  }

  // Crisp centerline dashes
  ctx.fillStyle = '#f8fafc';
  for (let x = 116; x < w - 120; x += 92) {
    ctx.fillRect(x, h / 2 - 5, 52, 10);
  }
  return c;
}

export function createTextureBundle(anisotropy: number): TextureBundle {
  const aniso = Math.max(1, Math.min(8, anisotropy));

  const stoneRed = finalizeTexture(
    makeStoneCanvas(101, [148, 136, 128], [186, 42, 38], false),
    true,
    4,
    1.6,
    aniso
  );
  const stoneBlue = finalizeTexture(
    makeStoneCanvas(202, [132, 140, 152], [38, 108, 212], false),
    true,
    4,
    1.6,
    aniso
  );
  const stoneNeutral = finalizeTexture(
    makeStoneCanvas(303, [142, 138, 130], [122, 118, 110], false),
    true,
    2,
    1.4,
    aniso
  );
  const stoneBump = finalizeTexture(
    makeStoneCanvas(101, [140, 140, 140], [140, 140, 140], true),
    false,
    4,
    1.6,
    aniso
  );

  const armorRed = finalizeTexture(
    makeArmorCanvas(511, [172, 42, 38], [116, 36, 32], [78, 32, 30], false),
    true,
    1,
    1,
    aniso
  );
  const armorBlue = finalizeTexture(
    makeArmorCanvas(522, [34, 96, 182], [28, 62, 116], [42, 52, 72], false),
    true,
    1,
    1,
    aniso
  );
  const armorBump = finalizeTexture(
    makeArmorCanvas(511, [128, 128, 128], [128, 128, 128], [128, 128, 128], true),
    false,
    1,
    1,
    aniso
  );

  const helipadRed = finalizeTexture(makeHelipadCanvas('#dc2626', '#ef4444'), true, 1, 1, aniso);
  helipadRed.wrapS = THREE.ClampToEdgeWrapping;
  helipadRed.wrapT = THREE.ClampToEdgeWrapping;
  const helipadBlue = finalizeTexture(makeHelipadCanvas('#2563eb', '#3b82f6'), true, 1, 1, aniso);
  helipadBlue.wrapS = THREE.ClampToEdgeWrapping;
  helipadBlue.wrapT = THREE.ClampToEdgeWrapping;

  const sandbag = finalizeTexture(makeSandbagCanvas(false), true, 3, 1, aniso);
  const sandbagBump = finalizeTexture(makeSandbagCanvas(true), false, 3, 1, aniso);
  const concrete = finalizeTexture(makeConcreteCanvas(false), true, 2, 2, aniso);
  const courtyard = finalizeTexture(makeConcreteCanvas(true), true, 8, 11, aniso);
  const roadMaps: Record<MapId, THREE.CanvasTexture> = {
    valley: finalizeTexture(makeRoadCanvasHorizontal('valley', false), true, 24, 1, aniso),
    desert: finalizeTexture(makeRoadCanvasHorizontal('desert', false), true, 24, 1, aniso),
    urban: finalizeTexture(makeRoadCanvasHorizontal('urban', false), true, 24, 1, aniso),
    winter: finalizeTexture(makeRoadCanvasHorizontal('winter', false), true, 24, 1, aniso),
  };
  const roadBumps: Record<MapId, THREE.CanvasTexture> = {
    valley: finalizeTexture(makeRoadCanvasHorizontal('valley', true), false, 24, 1, aniso),
    desert: finalizeTexture(makeRoadCanvasHorizontal('desert', true), false, 24, 1, aniso),
    urban: finalizeTexture(makeRoadCanvasHorizontal('urban', true), false, 24, 1, aniso),
    winter: finalizeTexture(makeRoadCanvasHorizontal('winter', true), false, 24, 1, aniso),
  };
  const road = roadMaps.valley;

  const smokePuff = new THREE.CanvasTexture(makeSoftPuffCanvas());
  smokePuff.colorSpace = THREE.SRGBColorSpace;
  const glowSprite = new THREE.CanvasTexture(makeGlowCanvas());
  glowSprite.colorSpace = THREE.SRGBColorSpace;
  const craterDecal = new THREE.CanvasTexture(makeCraterCanvas());
  craterDecal.colorSpace = THREE.SRGBColorSpace;
  const rotorDisc = new THREE.CanvasTexture(makeRotorDiscCanvas());
  rotorDisc.colorSpace = THREE.SRGBColorSpace;
  const runway = finalizeTexture(makeRunwayCanvas(), true, 1, 1, aniso);
  runway.wrapS = THREE.ClampToEdgeWrapping;
  runway.wrapT = THREE.ClampToEdgeWrapping;

  const groundMaps: Record<MapId, THREE.CanvasTexture> = {
    valley: finalizeTexture(
      makeGroundCanvas(11, [[76, 98, 52], [96, 114, 58], [88, 74, 50]]),
      true,
      24,
      14,
      aniso
    ),
    desert: finalizeTexture(
      makeGroundCanvas(22, [[188, 154, 108], [166, 128, 84], [208, 178, 128]]),
      true,
      24,
      14,
      aniso
    ),
    urban: finalizeTexture(
      makeGroundCanvas(33, [[86, 88, 84], [108, 104, 96], [68, 70, 72]]),
      true,
      24,
      14,
      aniso
    ),
    winter: finalizeTexture(
      makeGroundCanvas(44, [[204, 216, 226], [178, 194, 208], [134, 148, 160]]),
      true,
      24,
      14,
      aniso
    ),
  };

  const groundBump = finalizeTexture(
    makeGroundCanvas(55, [[128, 128, 128], [150, 150, 150], [100, 100, 100]], true),
    false,
    28,
    16,
    aniso
  );

  const all: THREE.Texture[] = [
    stoneRed,
    stoneBlue,
    stoneNeutral,
    stoneBump,
    armorRed,
    armorBlue,
    armorBump,
    helipadRed,
    helipadBlue,
    sandbag,
    sandbagBump,
    concrete,
    courtyard,
    road,
    smokePuff,
    glowSprite,
    craterDecal,
    rotorDisc,
    runway,
    groundBump,
    ...Object.values(groundMaps),
    ...Object.values(roadMaps),
    ...Object.values(roadBumps),
  ];

  return {
    stoneRed,
    stoneBlue,
    stoneNeutral,
    stoneBump,
    armorRed,
    armorBlue,
    armorBump,
    helipadRed,
    helipadBlue,
    sandbag,
    sandbagBump,
    concrete,
    courtyard,
    road,
    roadMaps,
    roadBumps,
    smokePuff,
    glowSprite,
    craterDecal,
    rotorDisc,
    runway,
    groundMaps,
    groundBump,
    dispose: () => {
      all.forEach((t) => t.dispose());
    },
  };
}
