import * as THREE from 'three';
import type { WeaponId } from '../game/weapons';

export interface SharedWeaponMaterials {
  blade: THREE.MeshStandardMaterial;
  edge: THREE.MeshBasicMaterial;
  dark: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  shield: THREE.MeshStandardMaterial;
  ropeNeutral: THREE.MeshStandardMaterial;
}

export interface WeaponPalette extends SharedWeaponMaterials {
  accent: THREE.MeshStandardMaterial;
}

export const WEAPON_CENTER_OFFSET: Record<WeaponId, number> = {
  none: 0,
  katana: 0.72,
  spear: 1.65,
  dagger: 0.32,
  shield: 0.3,
  rope: 0.25,
  knives: 0.22,
};

export function createSharedWeaponMaterials(): SharedWeaponMaterials {
  return {
    blade: new THREE.MeshStandardMaterial({
      color: 0xdde7e5,
      roughness: 0.26,
      metalness: 0.62,
      emissive: 0x9fc9d2,
      emissiveIntensity: 0.28,
      flatShading: true,
    }),
    edge: new THREE.MeshBasicMaterial({
      color: 0xf8fff9,
      toneMapped: false,
    }),
    dark: new THREE.MeshStandardMaterial({
      color: 0x1a2026,
      roughness: 0.55,
      metalness: 0.5,
      flatShading: true,
    }),
    wood: new THREE.MeshStandardMaterial({
      color: 0x3a2a21,
      roughness: 0.85,
      metalness: 0.04,
      flatShading: true,
    }),
    shield: new THREE.MeshStandardMaterial({
      color: 0x292f34,
      roughness: 0.5,
      metalness: 0.55,
      flatShading: true,
    }),
    ropeNeutral: new THREE.MeshStandardMaterial({
      color: 0x8a6b4a,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    }),
  };
}

export function makeWeaponPalette(
  shared: SharedWeaponMaterials,
  accent: string | THREE.Color,
  accentMaterial?: THREE.MeshStandardMaterial,
): WeaponPalette {
  const color = new THREE.Color(accent);
  const accentMat =
    accentMaterial ??
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.5,
      metalness: 0.2,
      emissive: color,
      emissiveIntensity: 0.3,
      flatShading: true,
    });
  return { ...shared, accent: accentMat };
}

function addCylinderZ(
  group: THREE.Group,
  radius: number,
  length: number,
  material: THREE.Material,
  z: number,
  radialSegments = 7,
  y = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, radialSegments), material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(0, y, z);
  group.add(mesh);
  return mesh;
}

function addBlade(
  group: THREE.Group,
  palette: WeaponPalette,
  zStart: number,
  length: number,
  width: number,
  thickness = 0.03,
): void {
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, thickness, length), palette.blade);
  body.position.set(0, 0, zStart + length / 2);
  group.add(body);

  const tipLength = Math.min(0.34, length * 0.22);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(width * 0.62, tipLength, 4), palette.blade);
  tip.rotation.x = Math.PI / 2;
  tip.position.set(0, 0, zStart + length + tipLength / 2 - 0.01);
  group.add(tip);

  const edge = new THREE.Mesh(new THREE.BoxGeometry(width * 0.15, thickness * 1.45, length * 0.9), palette.edge);
  edge.position.set(width * 0.4, thickness * 0.45, zStart + length * 0.48);
  group.add(edge);
}

/**
 * Single-edged nihonto blade. The curvature deepens toward the point (sakizori),
 * matching an uchigatana / 打刀 rather than a straight or koshizori tachi.
 */
function addCurvedBlade(
  group: THREE.Group,
  palette: WeaponPalette,
  zStart: number,
  length: number,
  width: number,
  thickness: number,
  bend: number,
): void {
  const segments = 16;
  const center = (t: number) => bend * Math.pow(t, 2.35);
  const taper = (t: number) => width * (1 - 0.16 * Math.pow(t, 2.2));
  const shape = new THREE.Shape();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = center(t) - taper(t) * 0.5;
    const y = length * t;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  // Kissaki: a short point at the end of the curve.
  shape.lineTo(center(1) - width * 0.05, length + 0.07);
  shape.lineTo(center(1) + width * 0.38, length - 0.03);
  for (let i = segments; i >= 0; i--) {
    const t = i / segments;
    shape.lineTo(center(t) + taper(t) * 0.5, length * t);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 4,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, zStart);
  const body = new THREE.Mesh(geo, palette.blade);
  body.castShadow = true;
  group.add(body);

  // A thin bright strip along the cutting edge catches the top-down light.
  const edgePoints: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    edgePoints.push(
      new THREE.Vector3(center(t) + taper(t) * 0.47, thickness * 0.43, zStart + length * t + 0.015),
    );
  }
  const edgeCurve = new THREE.CatmullRomCurve3(edgePoints);
  const edge = new THREE.Mesh(
    new THREE.TubeGeometry(edgeCurve, 28, 0.008, 4, false),
    palette.edge,
  );
  group.add(edge);
}

export function buildShortBlade(palette: WeaponPalette, bladeLength = 0.28, handleLength = 0.12): THREE.Group {

  const g = new THREE.Group();
  addCylinderZ(g, 0.036, handleLength, palette.wood, -handleLength / 2, 6);
  addCylinderZ(g, 0.05, 0.035, palette.dark, 0.015, 8);
  addBlade(g, palette, 0.035, bladeLength, 0.06, 0.024);
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 5, 4), palette.accent);
  knot.position.z = -handleLength - 0.015;
  g.add(knot);
  return g;
}

function buildKatana(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  // Uchigatana (打刀): a single-edged curved blade, tsuba guard and wrapped tsuka.
  addCylinderZ(g, 0.047, 0.4, palette.wood, -0.18, 7);
  for (let i = 0; i < 4; i++) {
    const wrap = addCylinderZ(g, 0.052, 0.035, palette.accent, -0.34 + i * 0.095, 7);
    wrap.scale.y = 0.9;
  }
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.058, 6, 5), palette.dark);
  pommel.position.z = -0.41;
  g.add(pommel);
  const guard = addCylinderZ(g, 0.135, 0.035, palette.dark, 0.035, 10);
  guard.scale.set(1, 0.72, 1);
  // Habaki: a small collar at the base of the blade.
  addCylinderZ(g, 0.058, 0.06, palette.accent, 0.075, 8);
  addCurvedBlade(g, palette, 0.1, 1.34, 0.084, 0.03, 0.14);
  return g;
}

function buildSpear(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  addCylinderZ(g, 0.03, 3.0, palette.wood, 1.4, 6);
  for (const z of [0.12, 0.8, 2.45, 2.9]) {
    addCylinderZ(g, 0.043, 0.08, palette.accent, z, 7);
  }
  const collar = addCylinderZ(g, 0.055, 0.2, palette.dark, 2.97, 6);
  collar.scale.z = 1;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.43, 4), palette.blade);
  head.rotation.x = Math.PI / 2;
  head.position.z = 3.16;
  g.add(head);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.028, 0.26), palette.edge);
  edge.position.set(0.035, 0.005, 3.04);
  g.add(edge);
  const tassel = new THREE.Mesh(new THREE.SphereGeometry(0.15, 7, 5), palette.accent);
  tassel.scale.set(1.0, 0.85, 1.75);
  tassel.position.z = 2.82;
  g.add(tassel);
  const tasselTail = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.42, 6), palette.accent);
  tasselTail.rotation.x = -Math.PI / 2;
  tasselTail.position.z = 2.5;
  g.add(tasselTail);
  // 缩减长枪建模：整体更短更细（与新的攻击距离 3.3 匹配）。
  g.scale.set(0.82, 0.82, 0.74);
  return g;
}

function buildDagger(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  addCylinderZ(g, 0.042, 0.24, palette.wood, -0.1, 6);
  addCylinderZ(g, 0.05, 0.05, palette.accent, -0.235, 6);
  const guard = addCylinderZ(g, 0.085, 0.035, palette.dark, 0.03, 8);
  guard.scale.set(1, 0.7, 1);
  addBlade(g, palette, 0.06, 0.58, 0.062, 0.026);
  return g;
}

function buildKnife(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  addCylinderZ(g, 0.034, 0.16, palette.wood, -0.07, 6);
  addCylinderZ(g, 0.04, 0.035, palette.accent, -0.155, 6);
  addCylinderZ(g, 0.045, 0.025, palette.dark, 0.015, 8);
  addBlade(g, palette, 0.03, 0.34, 0.055, 0.022);
  return g;
}

function buildShield(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  const centerZ = 0.3;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.085, 8), palette.shield);
  disc.rotation.x = Math.PI / 2;
  disc.rotation.z = Math.PI / 8;
  disc.position.set(0, 0, centerZ);
  g.add(disc);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.045, 6, 24), palette.accent);
  rim.position.set(0, 0, centerZ + 0.03);
  g.add(rim);

  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 5, 20), palette.dark);
  inner.position.set(0, 0, centerZ + 0.05);
  g.add(inner);

  const bandV = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.02, 0.035), palette.dark);
  bandV.position.set(0, 0, centerZ + 0.055);
  g.add(bandV);
  const bandH = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.07, 0.035), palette.dark);
  bandH.position.set(0, 0, centerZ + 0.055);
  g.add(bandH);

  const boss = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 7), palette.accent);
  boss.scale.z = 0.7;
  boss.position.set(0, 0, centerZ + 0.1);
  g.add(boss);
  return g;
}

function buildRope(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  const rope = addCylinderZ(g, 0.028, 1.28, palette.ropeNeutral, 0.22, 6);
  rope.scale.y = 0.85;
  for (let i = 0; i < 5; i++) {
    const knot = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 5, 4),
      i % 2 === 0 ? palette.accent : palette.ropeNeutral,
    );
    knot.position.z = -0.36 + i * 0.3;
    g.add(knot);
  }
  const frontBlade = buildShortBlade(palette, 0.26, 0.11);
  frontBlade.position.z = 0.85;
  g.add(frontBlade);
  const backBlade = buildShortBlade(palette, 0.26, 0.11);
  backBlade.rotation.y = Math.PI;
  backBlade.position.z = -0.42;
  g.add(backBlade);
  return g;
}

export function buildWeaponGroup(id: WeaponId, palette: WeaponPalette): THREE.Group {
  switch (id) {
    case 'katana':
      return buildKatana(palette);
    case 'spear':
      return buildSpear(palette);
    case 'dagger':
      return buildDagger(palette);
    case 'shield':
      return buildShield(palette);
    case 'rope':
      return buildRope(palette);
    case 'knives':
      return buildKnife(palette);
    default:
      return new THREE.Group();
  }
}

/** A weapon centered on its own volume, for projectiles and pickups. */
export function buildCenteredWeaponGroup(
  id: WeaponId,
  palette: WeaponPalette,
  scale = 1,
): THREE.Group {
  const outer = new THREE.Group();
  const inner = buildWeaponGroup(id, palette);
  inner.position.z = -WEAPON_CENTER_OFFSET[id];
  outer.add(inner);
  outer.scale.setScalar(scale);
  return outer;
}

/** Build one tiny blade stuck in a fighter for the knife status display. */
export function buildStuckKnife(palette: WeaponPalette): THREE.Group {
  const g = new THREE.Group();
  addCylinderZ(g, 0.028, 0.2, palette.dark, 0.0, 5);
  const guard = addCylinderZ(g, 0.05, 0.03, palette.accent, 0.1, 6);
  guard.scale.set(1, 0.7, 1);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.12), palette.accent);
  grip.position.z = -0.14;
  g.add(grip);
  return g;
}

export function disposeGroupGeometry(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) mesh.geometry.dispose();
  });
}
