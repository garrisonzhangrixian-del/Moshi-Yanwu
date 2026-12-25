import * as THREE from 'three';
import {
  ARENA_HALF_D,
  ARENA_HALF_W,
  OBSTACLES,
  SPAWN_X,
  clamp,
  lerp,
  normalize2,
  segmentAnyHit,
  smoothstep,
  TAU,
} from '../game/math';
import {
  WEAPON_DEFS,
  attackPhase,
  attackPhaseProgress,
  type AttackKind,
  type WeaponId,
} from '../game/weapons';
import { attackPose, effectiveReachDef } from '../game/combat';
import { TUNING, guardTuning, isExhausted } from '../game/tuning';
import type { Fighter, Pickup, Projectile, SimEvent } from '../game/types';
import type { Sim } from '../game/sim';
import {
  buildCenteredWeaponGroup,
  buildShortBlade,
  buildStuckKnife,
  buildWeaponGroup,
  createSharedWeaponMaterials,
  disposeGroupGeometry,
  makeWeaponPalette,
  WEAPON_CENTER_OFFSET,
  type SharedWeaponMaterials,
  type WeaponPalette,
} from './weaponModels';
import {
  makeBackdropTexture,
  makeFloorTexture,
  makeGlowTexture,
  makeInkBlotTexture,
  makeOuterGroundTexture,
} from './textures';

const UP = new THREE.Vector3(0, 1, 0);
const WEAPON_IDS: WeaponId[] = ['katana', 'spear', 'dagger', 'shield', 'rope', 'knives'];
const PLAYER_ACCENTS = ['#32d6c8', '#ff5a4b'];
const ATTACK_KINDS_SLASH: Set<AttackKind> = new Set(['slash', 'sweep']);
const FOV_BASE = 36;
const ROPE_SEGMENTS = 14;

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}

function cssColorToHex(color: string): number {
  return new THREE.Color(color).getHex();
}

interface FlashMaterial {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: THREE.Color;
  baseIntensity: number;
}

interface RopeJoint {
  x: number;
  y: number;
  z: number;
  ox: number;
  oy: number;
  oz: number;
}

interface ActorVisual {
  index: number;
  root: THREE.Group;
  bodyRoot: THREE.Group;
  weaponMount: THREE.Group;
  baseMount: THREE.Vector3;
  weapons: Map<WeaponId, THREE.Group>;
  accentMat: THREE.MeshStandardMaterial;
  scarfMat: THREE.MeshStandardMaterial;
  flashMats: FlashMaterial[];
  scarfPivots: THREE.Group[];
  scarfPhases: number[];
  stuckGroup: THREE.Group;
  stuckMeshes: THREE.Group[];
  shadowBlob: THREE.Mesh;
  telegraph: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  telegraphArc: number;
  guardArc: THREE.Mesh;
  guardMat: THREE.MeshBasicMaterial;
  recoveryRing: THREE.Mesh;
  recoveryMat: THREE.MeshBasicMaterial;
  ropeWorld: THREE.Group;
  ropeSegments: THREE.Mesh[];
  ropeJoints: RopeJoint[];
  ropeWasLash: boolean;
  ropeBladeA: THREE.Group;
  ropeBladeB: THREE.Group;
  ropeZoneGroup: THREE.Group;
  ropeZoneRing: THREE.Mesh;
  ropeZoneInner: THREE.Mesh;
  ropeZoneOuterMat: THREE.MeshBasicMaterial;
  ropeZoneInnerMat: THREE.MeshBasicMaterial;
  ropeZoneSpinner: THREE.Group;
  ropeZoneRope: THREE.Mesh;
  palette: WeaponPalette;
  deathProgress: number;
  bleedAccum: number;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  gravity: number;
  drag: number;
}

interface RingFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  fromScale: number;
  toScale: number;
  opacity: number;
}

interface ArcFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  opacity: number;
}

interface InkRippleFx {
  group: THREE.Group;
  mats: THREE.MeshBasicMaterial[];
  life: number;
  maxLife: number;
  radius: number;
  speed: number;
  strength: number;
  line: number;
}

interface InkBloomFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  strength: number;
  fromScale: number;
  toScale: number;
}

interface FloatFx {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  life: number;
  maxLife: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  driftX: number;
}

interface ProjectileVisual {
  root: THREE.Group;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  trail: THREE.Mesh;
  trailGeo: THREE.BufferGeometry;
  trailMat: THREE.MeshBasicMaterial;
  trailPositions: Float32Array;
  trailColors: Float32Array;
  trailCapacity: number;
  history: { x: number; y: number; z: number }[];
  baseColor: THREE.Color;
  palette: WeaponPalette;
}

interface PickupVisual {
  root: THREE.Group;
  hover: THREE.Group;
  ring: THREE.Mesh;
}

interface PreviewVisual {
  group: THREE.Group;
  line: THREE.Line;
  lineGeo: THREE.BufferGeometry;
  lineMat: THREE.LineBasicMaterial;
  linePositions: Float32Array;
  lineColors: Float32Array;
  lineCapacity: number;
  ribbon: THREE.Mesh;
  ribbonGeo: THREE.BufferGeometry;
  ribbonMat: THREE.MeshBasicMaterial;
  ribbonPositions: Float32Array;
  ribbonColors: Float32Array;
  ribbonCapacity: number;
  dots: THREE.Points;
  dotsGeo: THREE.BufferGeometry;
  dotsMat: THREE.PointsMaterial;
  dotsPositions: Float32Array;
  dotsColors: Float32Array;
  dotsCapacity: number;
  landing: THREE.Mesh;
  landingMat: THREE.MeshBasicMaterial;
  ropeGroup: THREE.Group;
  ropeLine: THREE.Mesh;
  ropeLineMat: THREE.MeshBasicMaterial;
  ropeOuterRing: THREE.Mesh;
  ropeInnerRing: THREE.Mesh;
  ropeOuterMat: THREE.MeshBasicMaterial;
  ropeInnerMat: THREE.MeshBasicMaterial;
}

const PARTICLE_CAPACITY = 420;

export class GameRenderer {
  public aimPreviewEnabled = true;
  /** 0 for the local/host duelist, 1 for the remote guest's own fighter. */
  public localFighterIndex: 0 | 1 = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly baseCamPos = new THREE.Vector3(0, 30, 12);
  private readonly camTarget = new THREE.Vector3(0, 0.1, 0.15);
  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();

  private readonly sharedMats: SharedWeaponMaterials;
  private readonly glowTex: THREE.CanvasTexture;
  private readonly floorTex: THREE.CanvasTexture;
  private readonly backdropTex: THREE.CanvasTexture;
  private readonly inkBlotTex: THREE.CanvasTexture;
  private readonly outerGroundTex: THREE.CanvasTexture;
  private readonly actorVisuals: ActorVisual[] = [];

  private readonly projectileVisuals = new Map<number, ProjectileVisual>();
  private readonly pickupVisuals = new Map<number, PickupVisual>();

  private readonly particles: Particle[] = [];
  private readonly particleGeo = new THREE.BufferGeometry();
  private readonly particlePositions = new Float32Array(PARTICLE_CAPACITY * 3);
  private readonly particleColors = new Float32Array(PARTICLE_CAPACITY * 3);
  private particlePoints!: THREE.Points;

  private readonly rings: RingFx[] = [];
  private readonly inkRipples: InkRippleFx[] = [];
  private readonly inkBlooms: InkBloomFx[] = [];
  private readonly stepTimers = [0, 0];
  private readonly dodgeTimers = [0, 0];
  private ambientInkTimer = 0.35;
  private readonly arcs: ArcFx[] = [];
  private readonly floats: FloatFx[] = [];

  private readonly ringFxGeo: THREE.BufferGeometry;
  private readonly ringFxGeoInner: THREE.BufferGeometry;
  private readonly sectorCache = new Map<number, THREE.BufferGeometry>();
  private readonly arcBandCache = new Map<string, THREE.BufferGeometry>();

  private preview!: PreviewVisual;
  private readonly effectRoot = new THREE.Group();
  private readonly lanterns: {
    light: THREE.PointLight;
    sprite: THREE.Sprite;
    halo: THREE.Sprite;
    baseIntensity: number;
    phase: number;
  }[] = [];
  private motes!: THREE.Points;
  private moteBase!: Float32Array;
  private centerSeal!: THREE.Mesh;
  private floorMats: THREE.MeshStandardMaterial[] = [];
  private readonly pickupPaletteGold: WeaponPalette;
  private readonly pickupPaletteKnife: WeaponPalette;
  private readonly pickupRingGoldMat: THREE.MeshBasicMaterial;
  private readonly pickupRingKnifeMat: THREE.MeshBasicMaterial;
  private readonly pickupRingGeo: THREE.BufferGeometry;
  private readonly shadowGeo: THREE.CircleGeometry;
  private readonly zoneRingGeo: THREE.BufferGeometry;
  private readonly inkBloomGeo: THREE.PlaneGeometry;

  private time = 0;
  private shake = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color(0xe7dec9);
    this.scene.fog = new THREE.FogExp2(0xd8ceb8, 0.0075);

    this.camera = new THREE.PerspectiveCamera(FOV_BASE, window.innerWidth / window.innerHeight, 0.1, 180);
    this.sharedMats = createSharedWeaponMaterials();
    this.glowTex = makeGlowTexture();
    this.floorTex = makeFloorTexture();
    this.backdropTex = makeBackdropTexture();
    this.inkBlotTex = makeInkBlotTexture();
    this.outerGroundTex = makeOuterGroundTexture();

    this.ringFxGeo = new THREE.RingGeometry(0.86, 1, 48);
    this.ringFxGeo.rotateX(-Math.PI / 2);
    this.ringFxGeoInner = new THREE.RingGeometry(0.52, 0.56, 40);
    this.ringFxGeoInner.rotateX(-Math.PI / 2);

    this.shadowGeo = new THREE.CircleGeometry(0.3, 20);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.zoneRingGeo = new THREE.RingGeometry(0.94, 1.0, 64);
    this.zoneRingGeo.rotateX(-Math.PI / 2);
    this.pickupRingGeo = new THREE.RingGeometry(0.33, 0.4, 30);
    this.pickupRingGeo.rotateX(-Math.PI / 2);
    this.inkBloomGeo = new THREE.PlaneGeometry(1, 1);
    this.inkBloomGeo.rotateX(-Math.PI / 2);

    this.pickupPaletteGold = makeWeaponPalette(this.sharedMats, '#b88449');
    this.pickupPaletteKnife = makeWeaponPalette(this.sharedMats, '#e5f5f7');
    this.pickupRingGoldMat = new THREE.MeshBasicMaterial({
      color: 0x8f5d2f,
      transparent: true,
      opacity: 0.7,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pickupRingKnifeMat = new THREE.MeshBasicMaterial({
      color: 0x356f7b,
      transparent: true,
      opacity: 0.7,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.scene.add(this.effectRoot);
    this.buildLights();
    this.buildWorld();
    this.buildParticleField();
    this.buildPreview();

    for (let i = 0; i < 2; i++) {
      const actor = this.createActor(i, PLAYER_ACCENTS[i]);
      this.actorVisuals.push(actor);
    }

    this.onResize();
    window.addEventListener('resize', this.onResize);
  }

  // ---------------------------------------------------------------------------
  // Scene construction
  // ---------------------------------------------------------------------------

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xfff4de, 0x595348, 1.02);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight(0xf3e7cf, 0.4);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight(0xfff0cf, 2.05);
    key.position.set(-11, 27, 15);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -19;
    key.shadow.camera.right = 19;
    key.shadow.camera.top = 16;
    key.shadow.camera.bottom = -16;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 75;
    key.shadow.bias = -0.00035;
    key.shadow.normalBias = 0.045;
    this.scene.add(key);
    this.scene.add(key.target);

    const rim = new THREE.DirectionalLight(0x7c9da8, 0.55);
    rim.position.set(10, 10, -18);
    rim.target.position.set(0, 0.2, 0);
    this.scene.add(rim);
    this.scene.add(rim.target);

    const frontFill = new THREE.DirectionalLight(0xffe3b9, 0.32);
    frontFill.position.set(6, 8, 14);
    frontFill.target.position.set(0, 0, 0);
    this.scene.add(frontFill);
    this.scene.add(frontFill.target);
  }

  private buildWorld(): void {
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(140, 140),
      new THREE.MeshStandardMaterial({
        map: this.outerGroundTex,
        color: 0xffffff,
        roughness: 1,
        metalness: 0,
      }),
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.52;
    outerGround.receiveShadow = true;
    this.scene.add(outerGround);

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x242522,
      roughness: 0.94,
      metalness: 0.05,
      flatShading: true,
    });
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(ARENA_HALF_W * 2 + 0.7, 0.42, ARENA_HALF_D * 2 + 0.7),
      baseMat,
    );
    base.position.y = -0.22;
    base.receiveShadow = true;
    this.scene.add(base);

    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTex,
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.04,
    });
    this.floorMats.push(floorMat);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_HALF_W * 2, ARENA_HALF_D * 2),
      floorMat,
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.012;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const curbMat = new THREE.MeshStandardMaterial({
      color: 0x2c2d29,
      roughness: 0.92,
      metalness: 0.06,
      flatShading: true,
    });
    const curbH = 0.2;
    const curbT = 0.22;
    const curbs: [number, number, number, number][] = [
      [0, ARENA_HALF_D, ARENA_HALF_W * 2 + curbT, curbT],
      [0, -ARENA_HALF_D, ARENA_HALF_W * 2 + curbT, curbT],
      [ARENA_HALF_W, 0, curbT, ARENA_HALF_D * 2 + curbT],
      [-ARENA_HALF_W, 0, curbT, ARENA_HALF_D * 2 + curbT],
    ];
    for (const [x, z, w, d] of curbs) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(w, curbH, d), curbMat);
      curb.position.set(x, curbH / 2 - 0.02, z);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.scene.add(curb);
    }

    // A faint ink ring at the centre seal, reacting gently to the water.
    const sealMat = new THREE.MeshBasicMaterial({
      color: 0x1e2425,
      transparent: true,
      opacity: 0.24,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.centerSeal = new THREE.Mesh(
      new THREE.RingGeometry(2.47, 2.52, 80),
      sealMat,
    );
    this.centerSeal.rotation.x = -Math.PI / 2;
    this.centerSeal.position.y = 0.03;
    this.centerSeal.visible = false;
    this.scene.add(this.centerSeal);

    // The panoramic ink painting stands behind the far edge like a scroll.
    const backdropWidth = ARENA_HALF_W * 2 + 12;
    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(backdropWidth, 8),
      new THREE.MeshBasicMaterial({
        map: this.backdropTex,
        depthWrite: true,
        toneMapped: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    backdrop.position.set(0, 3.6, -ARENA_HALF_D - 0.85);
    this.scene.add(backdrop);

    // A narrow dark ink sill hides the bottom seam of the painting scroll.
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(backdropWidth + 0.4, 0.38, 0.5),
      new THREE.MeshStandardMaterial({
        color: 0x292a26,
        roughness: 0.92,
        metalness: 0.06,
        flatShading: true,
      }),
    );
    sill.position.set(0, 0.14, -ARENA_HALF_D - 0.6);
    sill.castShadow = true;
    sill.receiveShadow = true;
    this.scene.add(sill);

    this.buildPillars();
    this.buildMotes();
  }

  private buildPillars(): void {
    const stone = new THREE.MeshStandardMaterial({
      color: 0x32332f,
      roughness: 0.9,
      metalness: 0.06,
      flatShading: true,
    });
    const stoneDark = new THREE.MeshStandardMaterial({
      color: 0x181916,
      roughness: 0.92,
      metalness: 0.08,
      flatShading: true,
    });
    const bronze = new THREE.MeshStandardMaterial({
      color: 0x7e633b,
      roughness: 0.56,
      metalness: 0.55,
      flatShading: true,
    });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xd67a3c, toneMapped: false });

    OBSTACLES.forEach((obs, index) => {
      const g = new THREE.Group();
      g.position.set(obs.x, 0, obs.z);

      const base = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.24, 1.34), stoneDark);
      base.position.y = 0.12;
      base.castShadow = true;
      base.receiveShadow = true;
      g.add(base);

      const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.3, 1.0), stone);
      shaft.position.y = 0.86;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      g.add(shaft);

      const band = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.08, 1.06), bronze);
      band.position.y = 1.0;
      band.castShadow = true;
      g.add(band);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 1.3), stoneDark);
      cap.position.y = 1.6;
      cap.castShadow = true;
      cap.receiveShadow = true;
      g.add(cap);

      // A carved vertical seam: reads as a pillar from above and gives spark placement.
      const seamMat = new THREE.MeshStandardMaterial({
        color: 0x3c4852,
        roughness: 0.7,
        metalness: 0.25,
        flatShading: true,
      });
      for (const [sx, sz] of [
        [0.505, 0],
        [-0.505, 0],
        [0, 0.505],
        [0, -0.505],
      ]) {
        const seam = new THREE.Mesh(new THREE.BoxGeometry(sx === 0 ? 0.12 : 0.02, 1.05, sz === 0 ? 0.12 : 0.02), seamMat);
        seam.position.set(sx, 0.88, sz);
        g.add(seam);
      }

      const lanternStand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 6), bronze);
      lanternStand.position.y = 1.79;
      g.add(lanternStand);

      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), glowMat);
      lantern.position.y = 2.0;
      g.add(lantern);

      const cageTop = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.16, 8), stoneDark);
      cageTop.position.y = 2.2;
      cageTop.castShadow = true;
      g.add(cageTop);
      const cageRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.035, 5, 14), bronze);
      cageRing.rotation.x = Math.PI / 2;
      cageRing.position.y = 2.0;
      g.add(cageRing);

      const haloMat = new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xd47e3c,
        transparent: true,
        opacity: 0.42,
        blending: THREE.NormalBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(0, 2.04, 0);
      halo.scale.setScalar(2.3);
      g.add(halo);

      const light = new THREE.PointLight(0xff9f58, 9, 7, 2);
      light.position.set(0, 2.15, 0);
      g.add(light);

      this.scene.add(g);
      this.lanterns.push({
        light,
        sprite: halo,
        halo,
        baseIntensity: 9,
        phase: index * 1.7 + 0.4,
      });
    });
  }

  private buildMotes(): void {
    const count = 170;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 10.5;
      positions[i * 3] = Math.cos(a) * r * 1.22;
      positions[i * 3 + 1] = 0.4 + Math.random() * 5.2;
      positions[i * 3 + 2] = Math.sin(a) * r * 0.8 - 1.5;
    }
    this.moteBase = positions.slice();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x36342f,
      size: 0.04,
      transparent: true,
      opacity: 0.2,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.motes = new THREE.Points(geo, mat);
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);
  }

  private buildParticleField(): void {
    this.particleGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.particlePositions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.particleGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.particleColors, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.particleGeo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size: 0.085,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.particlePoints = new THREE.Points(this.particleGeo, mat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 8;
    this.scene.add(this.particlePoints);
  }

  private buildPreview(): void {
    const group = new THREE.Group();
    group.visible = false;
    this.scene.add(group);

    const lineCapacity = 340;
    const linePositions = new Float32Array(lineCapacity * 3);
    const lineColors = new Float32Array(lineCapacity * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3).setUsage(THREE.DynamicDrawUsage));
    lineGeo.setDrawRange(0, 0);
    const lineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      toneMapped: false,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.frustumCulled = false;
    group.add(line);

    const ribbonCapacity = lineCapacity;
    const ribbonPositions = new Float32Array(ribbonCapacity * 2 * 3);
    const ribbonColors = new Float32Array(ribbonCapacity * 2 * 3);
    const ribbonIndices: number[] = [];
    for (let i = 0; i < ribbonCapacity - 1; i++) {
      const a = i * 2;
      ribbonIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3).setUsage(THREE.DynamicDrawUsage));
    ribbonGeo.setAttribute('color', new THREE.BufferAttribute(ribbonColors, 3).setUsage(THREE.DynamicDrawUsage));
    ribbonGeo.setIndex(ribbonIndices);
    ribbonGeo.setDrawRange(0, 0);
    const ribbonMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbon.frustumCulled = false;
    ribbon.renderOrder = 2;
    group.add(ribbon);

    const dotsCapacity = 120;
    const dotsPositions = new Float32Array(dotsCapacity * 3);
    const dotsColors = new Float32Array(dotsCapacity * 3);
    const dotsGeo = new THREE.BufferGeometry();
    dotsGeo.setAttribute('position', new THREE.BufferAttribute(dotsPositions, 3).setUsage(THREE.DynamicDrawUsage));
    dotsGeo.setAttribute('color', new THREE.BufferAttribute(dotsColors, 3).setUsage(THREE.DynamicDrawUsage));
    dotsGeo.setDrawRange(0, 0);
    const dotsMat = new THREE.PointsMaterial({
      size: 0.17,
      map: this.glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    const dots = new THREE.Points(dotsGeo, dotsMat);
    dots.frustumCulled = false;
    group.add(dots);

    const landingMat = new THREE.MeshBasicMaterial({
      color: 0x32d6c8,
      transparent: true,
      opacity: 0.8,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const landingGeo = new THREE.RingGeometry(0.21, 0.29, 32);
    landingGeo.rotateX(-Math.PI / 2);
    const landing = new THREE.Mesh(landingGeo, landingMat);
    landing.position.y = 0.045;
    group.add(landing);

    const ropeGroup = new THREE.Group();
    ropeGroup.visible = false;
    group.add(ropeGroup);
    const ropeLineMat = new THREE.MeshBasicMaterial({
      color: 0x32d6c8,
      transparent: true,
      opacity: 0.7,
      blending: THREE.NormalBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ropeLine = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.01, 1), ropeLineMat);
    ropeGroup.add(ropeLine);

    const ropeOuterMat = new THREE.MeshBasicMaterial({
      color: 0x32d6c8,
      transparent: true,
      opacity: 0.5,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ropeOuterRing = new THREE.Mesh(this.zoneRingGeo, ropeOuterMat);
    ropeOuterRing.position.y = 0.05;
    ropeGroup.add(ropeOuterRing);
    const ropeInnerMat = new THREE.MeshBasicMaterial({
      color: 0x32d6c8,
      transparent: true,
      opacity: 0.28,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ropeInnerRing = new THREE.Mesh(this.ringFxGeoInner, ropeInnerMat);
    ropeInnerRing.position.y = 0.051;
    ropeGroup.add(ropeInnerRing);

    this.preview = {
      group,
      line,
      lineGeo,
      lineMat,
      linePositions,
      lineColors,
      lineCapacity,
      ribbon,
      ribbonGeo,
      ribbonMat,
      ribbonPositions,
      ribbonColors,
      ribbonCapacity,
      dots,
      dotsGeo,
      dotsMat,
      dotsPositions,
      dotsColors,
      dotsCapacity,
      landing,
      landingMat,
      ropeGroup,
      ropeLine,
      ropeLineMat,
      ropeOuterRing,
      ropeInnerRing,
      ropeOuterMat,
      ropeInnerMat,
    };
  }

  // ---------------------------------------------------------------------------
  // Actor construction
  // ---------------------------------------------------------------------------

  private createActor(index: number, accent: string): ActorVisual {
    const accentColor = new THREE.Color(accent);
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.52,
      metalness: 0.18,
      emissive: accentColor,
      emissiveIntensity: 0.3,
      flatShading: true,
    });
    const scarfMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.6,
      metalness: 0.08,
      emissive: accentColor,
      emissiveIntensity: 0.12,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    const robeMat = new THREE.MeshStandardMaterial({
      color: index === 0 ? 0x14252c : 0x2a1818,
      roughness: 0.9,
      metalness: 0.05,
      flatShading: true,
    });
    const robeLightMat = new THREE.MeshStandardMaterial({
      color: index === 0 ? 0x223a43 : 0x442423,
      roughness: 0.84,
      metalness: 0.08,
      flatShading: true,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xc29c82,
      roughness: 0.8,
      metalness: 0.0,
      flatShading: true,
    });
    const hatMat = new THREE.MeshStandardMaterial({
      color: index === 0 ? 0x3c3327 : 0x121416,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const palette = makeWeaponPalette(this.sharedMats, accentColor, accentMat);

    const root = new THREE.Group();
    root.position.set(index === 0 ? -SPAWN_X : SPAWN_X, 0, 0);
    this.scene.add(root);

    const bodyRoot = new THREE.Group();
    root.add(bodyRoot);

    const shadowBlob = new THREE.Mesh(
      new THREE.CircleGeometry(0.58, 24),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    shadowBlob.rotation.x = -Math.PI / 2;
    shadowBlob.position.y = 0.022;
    root.add(shadowBlob);

    const addMesh = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      cast = true,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = cast;
      bodyRoot.add(m);
      return m;
    };

    // Legs and feet, mostly hidden by the robe.
    addMesh(new THREE.CylinderGeometry(0.075, 0.065, 0.35, 6), robeLightMat, 0.16, 0.22, 0.02);
    addMesh(new THREE.CylinderGeometry(0.075, 0.065, 0.35, 6), robeLightMat, -0.16, 0.22, 0.02);
    addMesh(new THREE.SphereGeometry(0.09, 7, 5), robeMat, 0.16, 0.09, 0.1).scale.set(1.2, 0.55, 1.8);
    addMesh(new THREE.SphereGeometry(0.09, 7, 5), robeMat, -0.16, 0.09, 0.1).scale.set(1.2, 0.55, 1.8);

    // Robe skirt and torso.
    addMesh(new THREE.CylinderGeometry(0.23, 0.43, 0.94, 7, 1), robeMat, 0, 0.57, 0);
    addMesh(new THREE.CylinderGeometry(0.27, 0.31, 0.62, 7, 1), robeLightMat, 0, 1.11, 0);
    addMesh(new THREE.SphereGeometry(0.31, 9, 6), robeLightMat, 0, 1.37, 0).scale.set(1.18, 0.52, 0.8);

    // A sash and a hanging knot make the silhouette less symmetrical.
    const belt = addMesh(new THREE.TorusGeometry(0.31, 0.052, 5, 16), accentMat, 0, 0.89, 0);
    belt.rotation.x = Math.PI / 2;
    const knot = addMesh(new THREE.SphereGeometry(0.075, 6, 5), accentMat, 0.27, 0.85, 0.17);
    knot.scale.set(0.8, 1.1, 0.8);
    addMesh(new THREE.BoxGeometry(0.11, 0.42, 0.035), scarfMat, 0.29, 0.62, 0.17).rotation.z = -0.16;

    // Arms leading toward the weapon hand.
    const limb = (sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, radius: number, mat: THREE.Material) => {
      const start = new THREE.Vector3(sx, sy, sz);
      const end = new THREE.Vector3(ex, ey, ez);
      const dir = end.clone().sub(start);
      const len = dir.length();
      const m = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.82, radius, len, 6), mat);
      m.position.copy(start).add(end).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(UP, dir.normalize());
      m.castShadow = true;
      bodyRoot.add(m);
    };
    limb(0.31, 1.28, 0.05, 0.17, 1.05, 0.36, 0.076, robeLightMat);
    limb(-0.31, 1.27, 0.04, -0.06, 1.01, 0.28, 0.07, robeLightMat);
    addMesh(new THREE.SphereGeometry(0.07, 7, 5), skinMat, 0.17, 1.04, 0.38);
    addMesh(new THREE.SphereGeometry(0.065, 7, 5), skinMat, -0.06, 1.0, 0.3);

    // Head.
    addMesh(new THREE.SphereGeometry(0.2, 10, 7), skinMat, 0, 1.59, 0.02);
    const collar = addMesh(new THREE.TorusGeometry(0.2, 0.05, 5, 14), robeMat, 0, 1.43, 0.0);
    collar.rotation.x = Math.PI / 2;

    if (index === 0) {
      const hat = addMesh(new THREE.ConeGeometry(0.64, 0.26, 12, 1, true), hatMat, 0, 1.84, 0.0);
      hat.rotation.y = 0.2;
      const band = addMesh(new THREE.TorusGeometry(0.32, 0.028, 5, 16), accentMat, 0, 1.755, 0);
      band.rotation.x = Math.PI / 2;
      // A short shoulder mantle.
      addMesh(new THREE.BoxGeometry(0.66, 0.1, 0.3), robeMat, 0, 1.38, -0.17);
    } else {
      const hair = addMesh(new THREE.SphereGeometry(0.215, 9, 7), hatMat, 0, 1.62, -0.03);
      hair.scale.set(1.02, 0.84, 1.02);
      const topKnot = addMesh(new THREE.SphereGeometry(0.11, 7, 6), hatMat, 0, 1.87, -0.08);
      topKnot.scale.set(0.9, 1.15, 0.9);
      const knotTie = addMesh(new THREE.TorusGeometry(0.115, 0.028, 5, 12), accentMat, 0, 1.79, -0.08);
      knotTie.rotation.x = Math.PI / 2;
      const headband = addMesh(new THREE.TorusGeometry(0.208, 0.035, 5, 16), accentMat, 0, 1.63, 0.005);
      headband.rotation.x = Math.PI / 2;
      // Shoulder guard on the off-hand side.
      addMesh(new THREE.BoxGeometry(0.26, 0.11, 0.34), palette.shield, -0.33, 1.36, 0.02);
    }

    // Waving scarf/back cloth. It stays short so it never hides a telegraph.
    const scarfPivots: THREE.Group[] = [];
    const scarfPhases: number[] = [];
    const makeRibbon = (width: number, length: number, x: number, y: number, z: number, phase: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const geo = new THREE.PlaneGeometry(width, length, 1, 4);
      geo.translate(0, length / 2, 0);
      const mesh = new THREE.Mesh(geo, scarfMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.castShadow = true;
      pivot.add(mesh);
      bodyRoot.add(pivot);
      scarfPivots.push(pivot);
      scarfPhases.push(phase);
    };
    const scarfLength = index === 0 ? 0.92 : 1.28;
    makeRibbon(index === 0 ? 0.23 : 0.27, scarfLength, 0.07, 1.34, -0.13, 0.0);
    makeRibbon(index === 0 ? 0.11 : 0.14, scarfLength * 0.68, -0.12, 1.29, -0.16, 1.7);

    // Weapon mount and all held weapon variants.
    const weaponMount = new THREE.Group();
    const baseMount = new THREE.Vector3(0.17, 1.05, 0.34);
    weaponMount.position.copy(baseMount);
    weaponMount.rotation.x = -0.08;
    bodyRoot.add(weaponMount);
    const weapons = new Map<WeaponId, THREE.Group>();
    for (const id of WEAPON_IDS) {
      const g = buildWeaponGroup(id, palette);
      g.visible = false;
      weaponMount.add(g);
      weapons.set(id, g);
    }

    // Knives stuck in the body.
    const stuckGroup = new THREE.Group();
    const stuckMeshes: THREE.Group[] = [];
    const stuckPositions: [number, number, number, number, number][] = [
      [0.23, 1.33, 0.12, 0.45, 0.5],
      [-0.27, 1.15, 0.14, -0.55, -0.6],
      [0.08, 0.94, 0.28, 0.3, 0.9],
      [-0.14, 1.4, -0.16, -0.3, -1.0],
      [0.33, 1.0, -0.06, 0.9, 0.2],
    ];
    for (const [x, y, z, rz, ry] of stuckPositions) {
      const knife = buildStuckKnife(palette);
      knife.position.set(x, y, z);
      knife.rotation.set(0.25, ry, rz);
      knife.visible = false;
      knife.scale.setScalar(1.25);
      stuckGroup.add(knife);
      stuckMeshes.push(knife);
    }
    bodyRoot.add(stuckGroup);

    // World-space rope for the one-ended lash. The chain is simulated as a
    // Verlet rope each frame, with one end pinned at the hand and the other at
    // the flying blade.
    const ropeWorld = new THREE.Group();
    ropeWorld.visible = false;
    this.scene.add(ropeWorld);
    const ropeSegmentGeo = new THREE.CylinderGeometry(1, 1, 1, 5);
    const ropeSegments: THREE.Mesh[] = [];
    for (let i = 0; i < ROPE_SEGMENTS; i++) {
      const seg = new THREE.Mesh(ropeSegmentGeo, palette.ropeNeutral);
      seg.castShadow = true;
      seg.visible = false;
      ropeWorld.add(seg);
      ropeSegments.push(seg);
    }
    const ropeJoints: RopeJoint[] = [];
    for (let i = 0; i <= ROPE_SEGMENTS; i++) {
      ropeJoints.push({ x: 0, y: 1, z: 0, ox: 0, oy: 1, oz: 0 });
    }
    const ropeBladeA = buildShortBlade(palette, 0.3, 0.13);
    ropeBladeA.scale.setScalar(1.2);
    ropeWorld.add(ropeBladeA);
    const ropeBladeB = buildShortBlade(palette, 0.3, 0.13);
    ropeBladeB.scale.setScalar(1.2);
    ropeWorld.add(ropeBladeB);

    // Spinning rope zone around the deployed tether anchor.
    const ropeZoneGroup = new THREE.Group();
    ropeZoneGroup.visible = false;
    this.scene.add(ropeZoneGroup);
    const ropeZoneOuterMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.34,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ropeZoneInnerMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.2,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ropeZoneRing = new THREE.Mesh(this.zoneRingGeo, ropeZoneOuterMat);
    ropeZoneRing.position.y = 0.01;
    ropeZoneGroup.add(ropeZoneRing);
    const ropeZoneInner = new THREE.Mesh(this.ringFxGeoInner, ropeZoneInnerMat);
    ropeZoneInner.position.y = 0.011;
    ropeZoneGroup.add(ropeZoneInner);
    const ropeZoneSpinner = new THREE.Group();
    ropeZoneSpinner.position.y = 0.98;
    ropeZoneGroup.add(ropeZoneSpinner);
    const ropeZoneRope = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.035, 0.035),
      accentMat,
    );
    ropeZoneRope.castShadow = true;
    ropeZoneSpinner.add(ropeZoneRope);
    const spinBladeA = buildShortBlade(palette, 0.26, 0.11);
    spinBladeA.rotation.y = Math.PI / 2;
    ropeZoneSpinner.add(spinBladeA);
    const spinBladeB = buildShortBlade(palette, 0.26, 0.11);
    spinBladeB.rotation.y = -Math.PI / 2;
    ropeZoneSpinner.add(spinBladeB);
    // Reuse ropeBladeA/B style names; these two blades live inside the spinner.
    // Store them by attaching references to the group, not the actor interface.
    (ropeZoneSpinner as THREE.Group & { userData: { bladeA: THREE.Group; bladeB: THREE.Group } }).userData.bladeA = spinBladeA;
    (ropeZoneSpinner as THREE.Group & { userData: { bladeA: THREE.Group; bladeB: THREE.Group } }).userData.bladeB = spinBladeB;

    // World-space telegraphs / guard arc / recovery ring.
    const telegraphMat = new THREE.MeshBasicMaterial({
      color: 0xffd07a,
      transparent: true,
      opacity: 0.18,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const telegraph = new THREE.Mesh(this.getSectorGeometry(90), telegraphMat);
    telegraph.position.y = 0.035;
    telegraph.visible = false;
    this.scene.add(telegraph);

    const guardMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.2,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const guardArc = new THREE.Mesh(this.getSectorGeometry(120), guardMat);
    guardArc.position.y = 0.04;
    guardArc.visible = false;
    this.scene.add(guardArc);

    const recoveryMat = new THREE.MeshBasicMaterial({
      color: 0xffd07a,
      transparent: true,
      opacity: 0.34,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const recoveryRing = new THREE.Mesh(this.ringFxGeo, recoveryMat);
    recoveryRing.position.y = 0.043;
    recoveryRing.scale.setScalar(0.54);
    recoveryRing.visible = false;
    this.scene.add(recoveryRing);

    // Root all body meshes cast shadows.
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    shadowBlob.castShadow = false;
    shadowBlob.receiveShadow = false;

    const flashMats: FlashMaterial[] = [robeMat, robeLightMat, accentMat, scarfMat].map((mat) => ({
      mat,
      baseEmissive: mat.emissive.clone(),
      baseIntensity: mat.emissiveIntensity,
    }));

    const actor: ActorVisual = {
      index,
      root,
      bodyRoot,
      weaponMount,
      baseMount,
      weapons,
      accentMat,
      scarfMat,
      flashMats,
      scarfPivots,
      scarfPhases,
      stuckGroup,
      stuckMeshes,
      shadowBlob,
      telegraph,
      telegraphMat,
      telegraphArc: 90,
      guardArc,
      guardMat,
      recoveryRing,
      recoveryMat,
      ropeWorld,
      ropeSegments,
      ropeJoints,
      ropeWasLash: false,
      ropeBladeA,
      ropeBladeB,
      ropeZoneGroup,
      ropeZoneRing,
      ropeZoneInner,
      ropeZoneOuterMat,
      ropeZoneInnerMat,
      ropeZoneSpinner,
      ropeZoneRope,
      palette,
      deathProgress: 0,
      bleedAccum: 0,
    };
    return actor;
  }

  // ---------------------------------------------------------------------------
  // Geometry helpers
  // ---------------------------------------------------------------------------

  private getSectorGeometry(arcDeg: number): THREE.BufferGeometry {
    const key = Math.round(arcDeg * 10) / 10;
    const cached = this.sectorCache.get(key);
    if (cached) return cached;
    const half = (arcDeg * Math.PI) / 360;
    const segments = Math.max(8, Math.round(arcDeg / 5));
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    for (let i = 0; i <= segments; i++) {
      const a = -half + (i / segments) * arcDeg * (Math.PI / 180);
      shape.lineTo(Math.sin(a), Math.cos(a));
    }
    shape.lineTo(0, 0);
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(Math.PI / 2);
    this.sectorCache.set(key, geo);
    return geo;
  }

  private setSector(mesh: THREE.Mesh, arcDeg: number): void {
    mesh.geometry = this.getSectorGeometry(arcDeg);
  }

  private getArcBandGeometry(arcDeg: number, innerRatio: number): THREE.BufferGeometry {
    const key = `${Math.round(arcDeg * 10) / 10}:${Math.round(innerRatio * 100) / 100}`;
    const cached = this.arcBandCache.get(key);
    if (cached) return cached;
    const half = (arcDeg * Math.PI) / 360;
    const segments = Math.max(8, Math.round(arcDeg / 4));
    const shape = new THREE.Shape();
    for (let i = 0; i <= segments; i++) {
      const a = -half + (i / segments) * arcDeg * (Math.PI / 180);
      const x = Math.sin(a);
      const y = Math.cos(a);
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    for (let i = segments; i >= 0; i--) {
      const a = -half + (i / segments) * arcDeg * (Math.PI / 180);
      shape.lineTo(Math.sin(a) * innerRatio, Math.cos(a) * innerRatio);
    }
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(Math.PI / 2);
    this.arcBandCache.set(key, geo);
    return geo;
  }

  private setRopeSegment(mesh: THREE.Mesh, ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.0001) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    mesh.scale.set(radius, len, radius);
    this.tmpV1.set(dx / len, dy / len, dz / len);
    mesh.quaternion.setFromUnitVectors(UP, this.tmpV1);
  }

  private orientBladeAt(blade: THREE.Group, x: number, y: number, z: number, dirX: number, dirZ: number): void {
    blade.position.set(x, y, z);
    blade.rotation.set(0, Math.atan2(dirX, dirZ), 0.12);
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------

  update(sim: Sim, dt: number): void {
    if (dt <= 0) this.shake = 0;
    this.time += dt;
    this.shake *= Math.exp(-8.5 * dt);
    if (this.shake < 0.0008) this.shake = 0;

    this.updateEnvironment(dt);
    for (const f of sim.fighters) {
      this.updateActor(this.actorVisuals[f.index], f, dt);
    }
    this.updateProjectiles(sim, dt);
    this.updatePickups(sim, dt);
    this.updatePreview(sim, dt);
    this.updateParticles(dt);
    this.updateEffects(dt);
    if (dt > 0) {
      this.ambientInkTimer -= dt;
      if (this.ambientInkTimer <= 0) {
        this.ambientInkTimer = 0.5 + Math.random() * 0.85;
        const x = (Math.random() * 2 - 1) * (ARENA_HALF_W - 1.1);
        const z = (Math.random() * 2 - 1) * (ARENA_HALF_D - 1.1);
        this.spawnInkRipple(x, z, 0.6, 0.2, 1.0, 1.25);
        if (Math.random() < 0.33) this.spawnInkBloom(x, z, 0.55);
      }
    }
    this.updateInkEffects(dt);
    this.updateFloats(dt);
    this.updateCamera();

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(): void {
    const s = this.shake;
    const ox = (Math.random() * 2 - 1) * s;
    const oy = (Math.random() * 2 - 1) * s * 0.45;
    const oz = (Math.random() * 2 - 1) * s;
    this.camera.position.set(this.baseCamPos.x + ox, this.baseCamPos.y + oy, this.baseCamPos.z + oz);
    this.camera.lookAt(this.camTarget);
  }

  private updateEnvironment(dt: number): void {
    for (const lantern of this.lanterns) {
      const wave =
        0.84 +
        Math.sin(this.time * 3.1 + lantern.phase) * 0.06 +
        Math.sin(this.time * 11.7 + lantern.phase * 2.1) * 0.035;
      lantern.light.intensity = lantern.baseIntensity * wave;
      lantern.halo.material.opacity = 0.62 + (wave - 0.84) * 0.8;
    }
    this.motes.rotation.y += dt * 0.013;
    (this.motes.material as THREE.PointsMaterial).opacity = 0.18 + Math.sin(this.time * 0.6) * 0.03;
    const sealMat = this.centerSeal.material as THREE.MeshBasicMaterial;
    sealMat.opacity = 0.2 + Math.sin(this.time * 0.8) * 0.03;
  }

  private tipTrail: [number, number] = [0, 0];

  /** 举架程度 0..1：启动期上升，生效期为 1，放下期下降。 */
  private guardRaise(f: Fighter): number {
    if (f.charge) return 1;
    if (f.guardPhase === 'startup') {
      const p = clamp(f.guardTimer / Math.max(0.01, f.guardStartDur), 0, 1);
      return easeOutCubic(p);
    }
    if (f.guardPhase === 'active') return 1;
    if (f.guardPhase === 'release') {
      return 1 - smoothstep(clamp(f.guardTimer / TUNING.guard.release, 0, 1));
    }
    return 0;
  }

  private updateActor(actor: ActorVisual, f: Fighter, dt: number): void {
    const root = actor.root;
    root.position.set(f.x, 0, f.z);
    const yaw = Math.atan2(f.facingX, f.facingZ);
    root.rotation.y = yaw;

    const alive = f.alive;
    actor.deathProgress = alive ? 0 : clamp(actor.deathProgress + dt * 2.8, 0, 1);
    const deadPose = easeOutCubic(actor.deathProgress);

    const bodyRoot = actor.bodyRoot;
    const t = this.time;
    const seed = actor.index * 1.71;
    const moving = Math.hypot(f.velocityX, f.velocityZ) > 0.4;
    const bob = Math.sin(t * 2.6 + seed) * 0.024;
    let bodyY = bob;
    let bodyX = moving ? 0.035 : 0;
    let bodyZ = 0;
    let lunge = 0;

    // Weapon pose variables.
    const mount = actor.weaponMount;
    const base = actor.baseMount;
    let mx = base.x;
    let my = base.y;
    let mz = base.z;
    let mrx = -0.08;
    let mry = 0;
    let mrz = 0;

    if (!alive) {
      bodyY = 0.28 * deadPose;
      bodyRoot.rotation.set(0, 0, -1.35 * deadPose);
      bodyRoot.position.set(0, bodyY, 0);
    } else {
      bodyRoot.rotation.set(bodyX, 0, bodyZ);
    }

    if (alive) {
      if (f.stunTimer > 0 && !f.attack) {
        bodyX = -0.24;
        bodyZ = Math.sin(t * 31 + seed) * 0.025;
        bodyY -= 0.04;
      }
      if (f.dodge) {
        bodyX = 0.3;
        bodyY -= 0.12;
        bodyZ = 0.12 * Math.sin(t * 18 + seed);
      }
      if (f.pullElapsed !== null) {
        bodyX = 0.3;
        bodyY -= 0.04;
      }
      const guardRaise = this.guardRaise(f);
      if (guardRaise > 0) {
        bodyX = (f.charge ? 0.22 : 0.07) * guardRaise;
        bodyY -= 0.055 * guardRaise;
      }

      if (f.attack) {
        const def = f.attack.def;
        const phase = attackPhase(def, f.attack.elapsed);
        const p = attackPhaseProgress(def, f.attack.elapsed);
        if (ATTACK_KINDS_SLASH.has(def.kind)) {
          const sign = def.swingDir >= 0 ? 1 : -1;
          const half = clamp((def.arcDeg * Math.PI) / 360 * 1.06, 0.55, 1.48);
          if (phase === 'windup') {
            mry = sign * half * 1.1 * easeOutCubic(p);
            bodyX = -0.02;
            bodyZ = -sign * 0.04 * easeOutCubic(p);
          } else if (phase === 'active') {
            mry = lerp(sign * half * 1.1, -sign * half * 1.04, easeOutCubic(p));
            bodyX = 0.1;
            bodyZ = sign * 0.06;
          } else if (phase === 'recovery') {
            mry = lerp(-sign * half * 1.04, 0, smoothstep(p));
            bodyX = 0.07;
            bodyZ = 0;
          }
          mz += phase === 'active' ? 0.08 * Math.sin(p * Math.PI) : 0;
        } else {
          let zOffset = 0;
          if (def.kind === 'bash') {
            if (phase === 'windup') zOffset = -0.14 * easeOutCubic(p);
            else if (phase === 'active') zOffset = lerp(-0.14, 0.34, easeOutCubic(p));
            else zOffset = lerp(0.34, 0, smoothstep(p));
            bodyX = phase === 'active' ? 0.14 : 0.04;
          } else if (def.kind === 'lash') {
            if (phase === 'windup') lunge = 0.05 * easeOutCubic(p);
            else if (phase === 'active') lunge = lerp(0.05, 0.22, easeOutCubic(p));
            else lunge = lerp(0.22, 0, smoothstep(p));
            bodyX = phase === 'active' ? 0.16 : phase === 'recovery' ? 0.1 : 0.04;
            mry = 0;
          } else if (def.kind === 'push') {
            if (phase === 'windup') lunge = -0.06 * easeOutCubic(p);
            else if (phase === 'active') lunge = lerp(-0.06, 0.28, easeOutCubic(p));
            else lunge = lerp(0.28, 0, smoothstep(p));
            bodyX = phase === 'active' ? 0.2 : 0.06;
          } else {
            // Thrust (spear, dagger, knife).
            if (phase === 'windup') zOffset = -0.18 * easeOutCubic(p);
            else if (phase === 'active') zOffset = lerp(-0.18, 0.48, easeOutCubic(p));
            else zOffset = lerp(0.48, 0, smoothstep(p));
            bodyX = phase === 'active' ? 0.13 : 0.03;
          }
          mz += zOffset;
          lunge += 0;
        }
      } else if (guardRaise > 0) {
        // 举架：武器横在身前；启动期逐渐抬起，放下期逐渐收回。
        mz += 0.2 * guardRaise;
        my += 0.045 * guardRaise;
        mrx = lerp(-0.08, -0.16, guardRaise);
      } else if (f.throwHeld) {
        mz -= 0.08;
        mrx = -0.14;
      }
    }

    // The weapon hand follows the current action.
    bodyY = clamp(bodyY, -0.16, 0.4);
    if (alive) {
      bodyRoot.position.set(0, bodyY, lunge);
      bodyRoot.rotation.set(bodyX, 0, bodyZ);
    }
    mount.position.set(mx, my, mz);
    mount.rotation.set(mrx, mry, mrz, 'XYZ');

    // Scarf waves, with a little extra motion while moving.
    actor.scarfPivots.forEach((pivot, i) => {
      const phase = actor.scarfPhases[i];
      const speed = moving ? 3.0 : 1.9;
      pivot.rotation.y = Math.sin(t * speed + seed + phase) * (moving ? 0.3 : 0.18);
      pivot.rotation.x = -0.06 + Math.sin(t * speed * 0.7 + phase) * 0.06;
    });

    // Show only the weapon actually in hand.
    const isDead = !alive;
    for (const [id, group] of actor.weapons) {
      let visible = id === f.weapon && !isDead;
      if (f.weapon === 'knives' && f.ammo <= 0) visible = false;
      if (f.weapon === 'rope' && (!f.attack || f.attack.def.kind === 'lash')) visible = false;
      group.visible = visible;
    }

    // Hit flash: a restrained tint so the silhouette never turns into a white ghost.
    const flash = clamp(f.hitFlash / 0.16, 0, 1);
    for (const fm of actor.flashMats) {
      fm.mat.emissive.copy(fm.baseEmissive);
      if (flash > 0) fm.mat.emissive.lerp(new THREE.Color(0xffffff), Math.min(1, flash * 0.28));
      fm.mat.emissiveIntensity = fm.baseIntensity + flash * 0.42;
    }

    // Knives visibly stuck in the body.
    actor.stuckMeshes.forEach((m, i) => {
      m.visible = i < Math.min(5, f.stuckKnives) && alive;
    });

    // Shadow blob fades while airborne or tumbling.
    const shadowMat = actor.shadowBlob.material as THREE.MeshBasicMaterial;
    shadowMat.opacity = alive ? 0.3 : 0.18;

    // No cone telegraph: damage is resolved by the moving weapon capsule itself.
    actor.telegraph.visible = false;

    // 格挡扇区：任意武器举架时显示（启动渐显、生效常亮、放下渐隐），力竭时变琥珀色。
    const raiseForArc = this.guardRaise(f);
    if (alive && f.guardPhase !== 'idle' && raiseForArc > 0) {
      const deg = Math.round(((2 * Math.acos(guardTuning(f.weapon).arcDot)) * 180) / Math.PI);
      actor.guardArc.geometry = this.getSectorGeometry(deg);
      actor.guardArc.visible = true;
      actor.guardArc.position.set(f.x, 0.041, f.z);
      actor.guardArc.rotation.y = Math.atan2(f.facingX, f.facingZ);
      actor.guardArc.scale.set(1.12, 1, 1.0);
      const live = f.guardPhase === 'active' ? 0.14 + 0.04 * Math.sin(t * 4.5) : 0.07 * raiseForArc;
      actor.guardMat.opacity = live;
      actor.guardMat.color.set(isExhausted(f.stamina) ? 0xd99a55 : 0x7fb0b8);
    } else {
      actor.guardArc.visible = false;
    }

    if (alive && f.charge) {
      this.tipTrail[f.index] -= dt;
      if (this.tipTrail[f.index] <= 0) {
        this.tipTrail[f.index] = 0.04;
        this.spawnInkRipple(f.x - f.charge.dirX * 0.4, f.z - f.charge.dirZ * 0.4, 0.9, 0.12, 1.1, 0.8);
      }
    }

    // 近战：墨痕只跟随「正在运动的武器末端」，不再显示整段攻击范围。
    if (alive && f.attack && attackPhase(f.attack.def, f.attack.elapsed) === 'active') {
      this.tipTrail[f.index] -= dt;
      if (this.tipTrail[f.index] <= 0) {
        this.tipTrail[f.index] = 0.028;
        const pose = attackPose(f.attack.def, f.attack.elapsed, Math.atan2(f.attack.dirZ, f.attack.dirX));
        this.spawnInkRipple(
          f.x + Math.cos(pose.angle) * pose.extension,
          f.z + Math.sin(pose.angle) * pose.extension,
          0.55,
          0.08,
          0.9,
          0.5,
        );
      }
    } else {
      this.tipTrail[f.index] = 0;
    }

    // Recovery "cannot act" ring.
    let recoverActive = false;
    let recoverProgress = 0;
    if (alive && f.attack) {
      const p = attackPhase(f.attack.def, f.attack.elapsed);
      if (p === 'recovery') {
        recoverActive = true;
        recoverProgress = attackPhaseProgress(f.attack.def, f.attack.elapsed);
      }
    }
    if (alive && f.pullElapsed !== null) {
      recoverActive = true;
      recoverProgress = clamp(f.pullElapsed / 0.45, 0, 1);
    }
    if (recoverActive) {
      actor.recoveryRing.visible = true;
      actor.recoveryRing.position.set(f.x, 0.044, f.z);
      const s = 0.56 + 0.06 * Math.sin(t * 8 + seed);
      actor.recoveryRing.scale.setScalar(s);
      actor.recoveryMat.opacity = 0.22 + 0.18 * Math.sin(Math.PI * clamp(recoverProgress, 0, 1));
    } else {
      actor.recoveryRing.visible = false;
    }

    this.updateRopeVisuals(actor, f, dt);
    this.updateBleed(actor, f, dt);

    if (alive && dt > 0) {
      const speed = Math.hypot(f.velocityX, f.velocityZ);
      this.stepTimers[f.index] -= dt;
      if (speed > 1.15 && !f.dodge && this.stepTimers[f.index] <= 0) {
        this.stepTimers[f.index] = speed > 4.5 ? 0.13 : 0.2;
        this.spawnInkRipple(f.x, f.z, 0.55, 0.17, 1.15, 1.0);
      }
      this.dodgeTimers[f.index] -= dt;
      if (f.dodge && this.dodgeTimers[f.index] <= 0) {
        this.dodgeTimers[f.index] = 0.045;
        this.spawnInkRipple(f.x, f.z, 0.72, 0.16, 1.35, 0.8);
      }
    }
  }

  private ropeTip = new WeakMap<ActorVisual, { x: number; y: number; z: number }>();

  /**
   * 双头绳刃的绳子：持握时两端下垂（可见两把刀，绳子有重力和弹性）；
   * 长甩时一端飞出，伸长到极限时绳头会滞后跟随挥动；收绳时绳子松弛、波动。
   */
  private updateRopeVisuals(actor: ActorVisual, f: Fighter, dt: number): void {
    actor.ropeZoneGroup.visible = false;
    const hasRope = f.alive && f.weapon === 'rope';
    const sweeping = !!f.attack && f.attack.def.kind === 'sweep';
    if (!hasRope || sweeping) {
      actor.ropeWorld.visible = false;
      actor.ropeWasLash = false;
      actor.ropeBladeA.visible = false;
      actor.ropeBladeB.visible = false;
      for (const seg of actor.ropeSegments) seg.visible = false;
      return;
    }
    const lash = f.attack && f.attack.def.kind === 'lash' ? f.attack : null;
    const side = lash && lash.end === 1 ? -1 : 1;
    const perpX = -f.facingZ;
    const perpZ = f.facingX;
    const handX = f.x + f.facingX * 0.24 + perpX * 0.13 * side;
    const handY = 1.0;
    const handZ = f.z + f.facingZ * 0.24 + perpZ * 0.13 * side;

    let tipX = handX;
    let tipY = handY;
    let tipZ = handZ;
    let slack = 1.085;
    let swingLag = 0;
    if (lash) {
      const def = effectiveReachDef(lash.def, lash.reachBonus);
      const aimAngle = Math.atan2(lash.dirZ, lash.dirX);
      const pose = attackPose(def, lash.elapsed, aimAngle);
      const len = Math.max(0.1, pose.extension);
      tipX = f.x + Math.cos(pose.angle) * len;
      tipZ = f.z + Math.sin(pose.angle) * len;
      // 绳头碰到石柱就停住，不穿模。
      const obstruction = segmentAnyHit(f.x, f.z, tipX, tipZ, 0.18);
      if (obstruction) {
        tipX = f.x + (tipX - f.x) * obstruction.t;
        tipZ = f.z + (tipZ - f.z) * obstruction.t;
      }
      const activeT = clamp((lash.elapsed - def.windup) / def.active, 0, 1);
      tipY = handY + Math.sin(activeT * Math.PI) * 0.1;
      // 收绳阶段：绳子松弛、波动（有弹性，不是一条直线）。
      if (lash.elapsed > def.windup + def.active) {
        const rp = clamp((lash.elapsed - def.windup - def.active) / Math.max(0.01, def.recovery), 0, 1);
        slack += 0.32 * Math.sin(rp * Math.PI) + 0.1 * rp;
      }
      // 伸长到接近极限：绳头滞后，跟随玩家的摆动。
      const ratio = clamp(lash.reachBonus / TUNING.rope.stretch.max, 0, 1);
      if (ratio >= TUNING.rope.swingFollowAt) swingLag = 1;
    }

    actor.ropeWorld.visible = true;
    actor.ropeBladeA.visible = true;
    actor.ropeBladeB.visible = true;

    const joints = actor.ropeJoints;
    const count = joints.length;
    const idleLen = TUNING.rope.idleLength;
    if (!actor.ropeWasLash) {
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const j = joints[i];
        j.x = handX;
        j.y = handY - t * idleLen * 0.9;
        j.z = handZ;
        j.ox = j.x;
        j.oy = j.y;
        j.oz = j.z;
      }
      actor.ropeWasLash = true;
      this.ropeTip.set(actor, { x: tipX, y: tipY, z: tipZ });
    }
    if (lash) {
      const sm = this.ropeTip.get(actor) ?? { x: tipX, y: tipY, z: tipZ };
      const k = swingLag ? Math.min(1, dt * 9) : Math.min(1, dt * 40);
      sm.x += (tipX - sm.x) * k;
      sm.y += (tipY - sm.y) * k;
      sm.z += (tipZ - sm.z) * k;
      this.ropeTip.set(actor, sm);
      tipX = sm.x;
      tipY = sm.y;
      tipZ = sm.z;
    }

    const step = Math.min(Math.max(dt, 0), 0.033);
    if (step > 0) {
      for (let i = 1; i < count - 1; i++) {
        const j = joints[i];
        const vx = (j.x - j.ox) * 0.9;
        const vy = (j.y - j.oy) * 0.9;
        const vz = (j.z - j.oz) * 0.9;
        j.ox = j.x;
        j.oy = j.y;
        j.oz = j.z;
        j.x += vx;
        j.y += vy - (lash ? 12 : 22) * step * step;
        j.z += vz;
        j.y = Math.max(0.08, j.y);
      }
      if (!lash) {
        const e = joints[count - 1];
        const vx = (e.x - e.ox) * 0.93;
        const vy = (e.y - e.oy) * 0.93;
        const vz = (e.z - e.oz) * 0.93;
        e.ox = e.x;
        e.oy = e.y;
        e.oz = e.z;
        e.x += vx;
        e.y = Math.max(0.1, e.y + vy - 22 * step * step);
        e.z += vz;
      }
    }
    const pinTip = (): void => {
      if (!lash) return;
      joints[count - 1].x = tipX;
      joints[count - 1].y = tipY;
      joints[count - 1].z = tipZ;
    };
    joints[0].x = handX;
    joints[0].y = handY;
    joints[0].z = handZ;
    pinTip();

    const straight = Math.hypot(tipX - handX, tipY - handY, tipZ - handZ);
    const targetLength = lash
      ? Math.max(0.04, (straight / (count - 1)) * slack)
      : idleLen / (count - 1);
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < count - 1; i++) {
        const a = joints[i];
        const b = joints[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.0001) continue;
        const diff = (d - targetLength) / d;
        const tipPinned = !!lash;
        const wa = i === 0 ? 0 : tipPinned && i + 1 === count - 1 ? 1 : 0.5;
        const wb = i === 0 ? 1 : tipPinned && i + 1 === count - 1 ? 0 : 0.5;
        a.x += dx * diff * wa;
        a.y += dy * diff * wa;
        a.z += dz * diff * wa;
        b.x -= dx * diff * wb;
        b.y -= dy * diff * wb;
        b.z -= dz * diff * wb;
      }
      joints[0].x = handX;
      joints[0].y = handY;
      joints[0].z = handZ;
      pinTip();
    }

    const endJ = joints[count - 1];
    tipX = endJ.x;
    tipY = endJ.y;
    tipZ = endJ.z;
    for (let i = 0; i < count - 1; i++) {
      const a = joints[i];
      const b = joints[i + 1];
      this.setRopeSegment(actor.ropeSegments[i], a.x, a.y, a.z, b.x, b.y, b.z, 0.028);
    }
    const lastA = joints[count - 2];
    const lastB = joints[count - 1];
    const lastDx = lastB.x - lastA.x;
    const lastDz = lastB.z - lastA.z;
    const lastLen = Math.hypot(lastDx, lastDz) || 1;
    this.orientBladeAt(actor.ropeBladeA, tipX, tipY, tipZ, lastDx / lastLen, lastDz / lastLen);
    const firstA = joints[0];
    const firstB = joints[1];
    const firstDx = firstA.x - firstB.x;
    const firstDz = firstA.z - firstB.z;
    const firstLen = Math.hypot(firstDx, firstDz) || 1;
    this.orientBladeAt(actor.ropeBladeB, handX, handY, handZ, firstDx / firstLen, firstDz / firstLen);
  }

  private updateBleed(actor: ActorVisual, f: Fighter, dt: number): void {
    if (!f.alive || f.bleedStacks.length === 0) {
      actor.bleedAccum = 0;
      return;
    }
    actor.bleedAccum += dt;
    if (actor.bleedAccum > 0.16) {
      actor.bleedAccum = 0;
      this.burst(
        f.x + (Math.random() - 0.5) * 0.4,
        0.8 + Math.random() * 0.7,
        f.z + (Math.random() - 0.5) * 0.4,
        '#8e2435',
        1,
        0.35,
        0.8,
        7,
        0.55,
        0.18,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Projectiles and pickups
  // ---------------------------------------------------------------------------

  private updateProjectiles(sim: Sim, dt: number): void {
    const alive = new Set<number>();
    for (const p of sim.projectiles) {
      alive.add(p.id);
      let v = this.projectileVisuals.get(p.id);
      if (!v) {
        v = this.createProjectileVisual(p);
        this.projectileVisuals.set(p.id, v);
      }
      this.syncProjectileVisual(v, p);
    }
    for (const [id, v] of this.projectileVisuals) {
      if (!alive.has(id)) {
        this.removeProjectileVisual(id, v);
      }
    }
  }

  private createProjectileVisual(p: Projectile): ProjectileVisual {
    const baseColor = new THREE.Color(p.color);
    if (p.mode === 'shield' && p.shieldMode === 'ricochet') baseColor.set('#ffb347');
    if (p.mode === 'knife') baseColor.lerp(new THREE.Color(0xffffff), 0.38);
    const palette = makeWeaponPalette(this.sharedMats, p.color);
    const root = new THREE.Group();
    const centered = buildCenteredWeaponGroup(p.weapon, palette);
    // 盾牌飞出时是横向的（盘面朝上，像飞盘一样旋转），不是竖着的。
    if (p.mode === 'shield') centered.rotation.x = -Math.PI / 2;
    root.add(centered);
    this.scene.add(root);

    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      toneMapped: false,
    });
    const shadow = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadow.position.set(p.x, 0.032, p.z);
    this.scene.add(shadow);

    const cap = 15;
    const pos = new Float32Array(cap * 2 * 3);
    const col = new Float32Array(cap * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < cap - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(indices);
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.68,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const trail = new THREE.Mesh(geo, mat);
    trail.frustumCulled = false;
    trail.renderOrder = 6;
    this.scene.add(trail);

    return {
      root,
      shadow,
      shadowMat,
      trail,
      trailGeo: geo,
      trailMat: mat,
      trailPositions: pos,
      trailColors: col,
      trailCapacity: cap,
      history: [{ x: p.x, y: p.y, z: p.z }],
      baseColor,
      palette,
    };
  }

  private syncProjectileVisual(v: ProjectileVisual, p: Projectile): void {
    v.root.position.set(p.x, p.y, p.z);
    const baseYaw = Math.atan2(p.dirX, p.dirZ);
    const spin = p.spin ? this.time * 15 + p.id * 1.7 : 0;
    v.root.rotation.y = baseYaw + spin;
    v.root.rotation.z = p.mode === 'shield' ? p.turnSide * 0.16 : 0;

    v.shadow.position.set(p.x, 0.032, p.z);
    const height = Math.max(0, p.y);
    const scale = clamp(1 - height * 0.05, 0.55, 1);
    v.shadow.scale.setScalar(scale);
    v.shadowMat.opacity = clamp(0.4 - height * 0.03, 0.12, 0.4);

    // Record the path for a glowing ribbon trail.
    const last = v.history[0];
    const moved = Math.hypot(p.x - last.x, p.z - last.z) + Math.abs(p.y - last.y);
    if (moved > 0.025) {
      v.history.unshift({ x: p.x, y: p.y, z: p.z });
      if (v.history.length > v.trailCapacity) v.history.pop();
    }
    const n = v.history.length;
    const geo = v.trailGeo;
    if (n < 2) {
      geo.setDrawRange(0, 0);
      return;
    }
    let ratio = 1;
    if (p.phase === 'outbound') ratio = p.tau / (p.age + p.tau);
    const halfWidth = 0.035 + ratio * 0.075;
    const positions = v.trailPositions;
    const colors = v.trailColors;
    for (let i = 0; i < n; i++) {
      const pt = v.history[i];
      const prev = v.history[Math.max(0, i - 1)];
      const next = v.history[Math.min(n - 1, i + 1)];
      let tx = prev.x - next.x;
      let tz = prev.z - next.z;
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-5) {
        tx = 1;
        tz = 0;
      } else {
        tx /= tl;
        tz /= tl;
      }
      const px = -tz;
      const pz = tx;
      const bright = (1 - i / Math.max(1, n - 1)) * 0.8 + 0.2;
      const o = i * 2 * 3;
      positions[o] = pt.x + px * halfWidth;
      positions[o + 1] = pt.y;
      positions[o + 2] = pt.z + pz * halfWidth;
      positions[o + 3] = pt.x - px * halfWidth;
      positions[o + 4] = pt.y;
      positions[o + 5] = pt.z - pz * halfWidth;
      const r = v.baseColor.r * bright;
      const g = v.baseColor.g * bright;
      const b = v.baseColor.b * bright;
      colors[o] = r;
      colors[o + 1] = g;
      colors[o + 2] = b;
      colors[o + 3] = r;
      colors[o + 4] = g;
      colors[o + 5] = b;
    }
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = geo.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    geo.setDrawRange(0, (n - 1) * 6);
  }

  private removeProjectileVisual(id: number, v: ProjectileVisual): void {
    this.scene.remove(v.root);
    this.scene.remove(v.shadow);
    this.scene.remove(v.trail);
    disposeGroupGeometry(v.root);
    v.palette.accent.dispose();
    v.shadowMat.dispose();
    v.trailGeo.dispose();
    v.trailMat.dispose();
    this.projectileVisuals.delete(id);
  }

  private updatePickups(sim: Sim, dt: number): void {
    const alive = new Set<number>();
    for (const pk of sim.pickups) {
      alive.add(pk.id);
      let v = this.pickupVisuals.get(pk.id);
      if (!v) {
        v = this.createPickupVisual(pk);
        this.pickupVisuals.set(pk.id, v);
      }
      const y = 0.22 + Math.sin(this.time * 2.2 + pk.id) * 0.045;
      v.hover.position.set(pk.x, y, pk.z);
      v.hover.rotation.y = this.time * 0.8 + pk.id * 0.6;
      v.hover.rotation.z = Math.sin(this.time * 1.4 + pk.id) * 0.08;
      const ringMat = v.ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = 0.35 + Math.sin(this.time * 3.2 + pk.id) * 0.11;
      v.ring.position.set(pk.x, 0.042, pk.z);
    }
    for (const [id, v] of this.pickupVisuals) {
      if (!alive.has(id)) {
        this.scene.remove(v.root);
        // The ring geo/material is shared across pickups; only the weapon model is owned.
        disposeGroupGeometry(v.hover);
        this.pickupVisuals.delete(id);
      }
    }
  }

  private createPickupVisual(pk: Pickup): PickupVisual {
    const palette = pk.weapon === 'knives' ? this.pickupPaletteKnife : this.pickupPaletteGold;
    const root = new THREE.Group();
    this.scene.add(root);
    const hover = new THREE.Group();
    root.add(hover);
    const weapon = buildCenteredWeaponGroup(pk.weapon, palette, 0.92);
    hover.add(weapon);

    const ring = new THREE.Mesh(
      this.pickupRingGeo,
      pk.weapon === 'knives' ? this.pickupRingKnifeMat : this.pickupRingGoldMat,
    );
    ring.position.y = 0.042;
    root.add(ring);
    return { root, hover, ring };
  }

  // ---------------------------------------------------------------------------
  // Aim preview
  // ---------------------------------------------------------------------------

  private updatePreview(sim: Sim, dt: number): void {
    const f = sim.fighters[this.localFighterIndex];
    const canAim =
      this.aimPreviewEnabled &&
      sim.state.phase === 'active' &&
      f.alive &&
      f.throwHeld &&
      !f.attack &&
      !f.dodge &&
      !f.guarding &&
      f.pullElapsed === null &&
      f.throwRecover <= 0;

    const pv = this.preview;
    if (!canAim) {
      pv.group.visible = false;
      return;
    }

    pv.ropeGroup.visible = false;
    const preview = sim.getThrowPreview(f);
    if (!preview) {
      pv.group.visible = false;
      return;
    }

    pv.line.visible = true;
    pv.ribbon.visible = true;
    pv.dots.visible = true;
    pv.landing.visible = true;

    const accent = new THREE.Color(f.accent);
    let baseColor = accent.clone();
    if (preview.mode === 'shield-ricochet') baseColor = new THREE.Color(0xffb347);
    else if (preview.mode === 'knife') baseColor.lerp(new THREE.Color(0xffffff), 0.35);
    else if (preview.mode === 'shield-arc') baseColor.lerp(new THREE.Color(0xffffff), 0.18);
    baseColor.multiplyScalar(1.0);

    const [dirX, dirZ] = normalize2(f.aimX - f.x, f.aimZ - f.z, f.facingX, f.facingZ);
    const start = { x: f.x + dirX * 0.38, y: 1.08, z: f.z + dirZ * 0.38, ratio: 1 };
    const pts = [start, ...preview.points];
    const count = Math.min(pts.length, pv.lineCapacity);
    for (let i = 0; i < count; i++) {
      const pt = pts[i];
      pv.linePositions[i * 3] = pt.x;
      pv.linePositions[i * 3 + 1] = pt.y;
      pv.linePositions[i * 3 + 2] = pt.z;
      const bright = 0.42 + 0.58 * clamp(pt.ratio, 0, 1);
      pv.lineColors[i * 3] = baseColor.r * bright;
      pv.lineColors[i * 3 + 1] = baseColor.g * bright;
      pv.lineColors[i * 3 + 2] = baseColor.b * bright;

      // A camera-facing horizontal ribbon gives the path real visual weight;
      // WebGL mostly ignores LineBasicMaterial.linewidth.
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(count - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-5) {
        tx = dirX;
        tz = dirZ;
      } else {
        tx /= tl;
        tz /= tl;
      }
      const halfW = 0.042 + 0.014 * clamp(pt.ratio, 0, 1);
      const rx = -tz * halfW;
      const rz = tx * halfW;
      const ro = i * 2 * 3;
      pv.ribbonPositions[ro] = pt.x + rx;
      pv.ribbonPositions[ro + 1] = pt.y;
      pv.ribbonPositions[ro + 2] = pt.z + rz;
      pv.ribbonPositions[ro + 3] = pt.x - rx;
      pv.ribbonPositions[ro + 4] = pt.y;
      pv.ribbonPositions[ro + 5] = pt.z - rz;
      pv.ribbonColors[ro] = baseColor.r * bright * 0.55;
      pv.ribbonColors[ro + 1] = baseColor.g * bright * 0.55;
      pv.ribbonColors[ro + 2] = baseColor.b * bright * 0.55;
      pv.ribbonColors[ro + 3] = baseColor.r * bright * 0.55;
      pv.ribbonColors[ro + 4] = baseColor.g * bright * 0.55;
      pv.ribbonColors[ro + 5] = baseColor.b * bright * 0.55;

      if (i % 2 === 0 || i === count - 1) {
        const j = Math.floor(i / 2);
        if (j < pv.dotsCapacity) {
          pv.dotsPositions[j * 3] = pt.x;
          pv.dotsPositions[j * 3 + 1] = pt.y;
          pv.dotsPositions[j * 3 + 2] = pt.z;
          pv.dotsColors[j * 3] = baseColor.r * bright * 0.85;
          pv.dotsColors[j * 3 + 1] = baseColor.g * bright * 0.85;
          pv.dotsColors[j * 3 + 2] = baseColor.b * bright * 0.85;
        }
      }
    }
    const linePos = pv.lineGeo.getAttribute('position') as THREE.BufferAttribute;
    const lineCol = pv.lineGeo.getAttribute('color') as THREE.BufferAttribute;
    linePos.needsUpdate = true;
    lineCol.needsUpdate = true;
    pv.lineGeo.setDrawRange(0, count);
    const ribbonPos = pv.ribbonGeo.getAttribute('position') as THREE.BufferAttribute;
    const ribbonCol = pv.ribbonGeo.getAttribute('color') as THREE.BufferAttribute;
    ribbonPos.needsUpdate = true;
    ribbonCol.needsUpdate = true;
    pv.ribbonGeo.setDrawRange(0, Math.max(0, count - 1) * 6);
    const dotCount = Math.min(Math.floor((count - 1) / 2) + 1, pv.dotsCapacity);
    const dotsPos = pv.dotsGeo.getAttribute('position') as THREE.BufferAttribute;
    const dotsCol = pv.dotsGeo.getAttribute('color') as THREE.BufferAttribute;
    dotsPos.needsUpdate = true;
    dotsCol.needsUpdate = true;
    pv.dotsGeo.setDrawRange(0, dotCount);
    pv.dotsMat.color.set(0xffffff);
    pv.dotsMat.size = 0.165 + 0.02 * Math.sin(this.time * 6);

    pv.landing.position.set(preview.landingX, 0.047, preview.landingZ);
    const pulseScale = 1 + 0.08 * Math.sin(this.time * 6.5);
    pv.landing.scale.setScalar(pulseScale);
    pv.landingMat.color.copy(baseColor);
    pv.landingMat.opacity = 0.7 + 0.2 * Math.sin(this.time * 6.5);
    pv.group.visible = true;
  }

  // ---------------------------------------------------------------------------
  // Particles / effects / floating text
  // ---------------------------------------------------------------------------

  private burst(
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    count: number,
    speed: number,
    up: number,
    gravity: number,
    life: number,
    brightness = 1.0,
  ): void {
    const base = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= PARTICLE_CAPACITY) break;
      const a = Math.random() * TAU;
      const s = speed * (0.35 + Math.random() * 0.75);
      const maxLife = life * (0.65 + Math.random() * 0.55);
      const b = brightness * (0.75 + Math.random() * 0.55);
      this.particles.push({
        x,
        y,
        z,
        vx: Math.cos(a) * s,
        vy: (up + Math.random() * 0.6) * Math.max(0.4, s),
        vz: Math.sin(a) * s,
        life: maxLife,
        maxLife,
        r: base.r * b,
        g: base.g * b,
        b: base.b * b,
        gravity,
        drag: 1.5,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles[i] = this.particles[this.particles.length - 1];
        this.particles.pop();
        continue;
      }
      p.vy -= p.gravity * dt;
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.03) {
        p.y = 0.03;
        p.vy = Math.abs(p.vy) * 0.25;
        p.vx *= 0.65;
        p.vz *= 0.65;
      }
    }
    const n = Math.min(this.particles.length, PARTICLE_CAPACITY);
    for (let i = 0; i < n; i++) {
      const p = this.particles[i];
      const fade = clamp(p.life / p.maxLife, 0, 1);
      this.particlePositions[i * 3] = p.x;
      this.particlePositions[i * 3 + 1] = p.y;
      this.particlePositions[i * 3 + 2] = p.z;
      const bright = fade * fade;
      this.particleColors[i * 3] = p.r * bright;
      this.particleColors[i * 3 + 1] = p.g * bright;
      this.particleColors[i * 3 + 2] = p.b * bright;
    }
    const pos = this.particleGeo.getAttribute('position') as THREE.BufferAttribute;
    const col = this.particleGeo.getAttribute('color') as THREE.BufferAttribute;
    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.particleGeo.setDrawRange(0, n);
  }

  private addRing(
    x: number,
    z: number,
    color: THREE.ColorRepresentation,
    fromScale: number,
    toScale: number,
    life: number,
    opacity: number,
    y = 0.048,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.ringFxGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(fromScale);
    this.effectRoot.add(mesh);
    this.rings.push({ mesh, mat, life, maxLife: life, fromScale, toScale, opacity });
  }

  /** Brush-on-water ripple: outer ink, inner ink, and a pale paper highlight. */
  private spawnInkRipple(
    x: number,
    z: number,
    strength = 1,
    initialRadius = 0.22,
    speed = 1.35,
    life = 1.15,
  ): void {
    if (this.inkRipples.length >= 90) return;
    const group = new THREE.Group();
    group.position.set(x, 0.034 + Math.random() * 0.004, z);
    const mats: THREE.MeshBasicMaterial[] = [];
    for (const [color, opacity] of [
      [0x11191c, 0.46],
      [0x11191c, 0.27],
      [0xf7efdb, 0.38],
    ] as [number, number][]) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: opacity * strength,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.ringFxGeo, mat);
      mesh.renderOrder = 2;
      group.add(mesh);
      mats.push(mat);
    }
    (group.children[0] as THREE.Mesh).scale.setScalar(initialRadius);
    (group.children[1] as THREE.Mesh).scale.setScalar(initialRadius * 0.82);
    (group.children[2] as THREE.Mesh).scale.setScalar(initialRadius * 0.93);
    (group.children[2] as THREE.Mesh).position.y = 0.003;
    this.effectRoot.add(group);
    this.inkRipples.push({
      group,
      mats,
      life,
      maxLife: life,
      radius: initialRadius,
      speed,
      strength,
      line: 1,
    });
  }

  private spawnInkBloom(x: number, z: number, strength = 1): void {
    if (this.inkBlooms.length >= 28) return;
    const mat = new THREE.MeshBasicMaterial({
      map: this.inkBlotTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.inkBloomGeo, mat);
    mesh.position.set(x, 0.029, z);
    mesh.rotation.y = Math.random() * TAU;
    mesh.renderOrder = 1;
    this.effectRoot.add(mesh);
    this.inkBlooms.push({
      mesh,
      mat,
      life: 1.7,
      maxLife: 1.7,
      strength,
      fromScale: 0.7 * strength,
      toScale: 3.5 * strength,
    });
  }

  private updateInkEffects(dt: number): void {
    for (let i = this.inkRipples.length - 1; i >= 0; i--) {
      const r = this.inkRipples[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.effectRoot.remove(r.group);
        for (const m of r.mats) m.dispose();
        this.inkRipples.splice(i, 1);
        continue;
      }
      r.radius += r.speed * dt;
      r.speed *= Math.pow(0.5, dt);
      const fade = clamp(r.life / r.maxLife, 0, 1);
      const outer = r.group.children[0] as THREE.Mesh;
      const inner = r.group.children[1] as THREE.Mesh;
      const highlight = r.group.children[2] as THREE.Mesh;
      outer.scale.setScalar(r.radius);
      inner.scale.setScalar(r.radius * 0.82);
      highlight.scale.setScalar(r.radius * 0.93);
      r.mats[0].opacity = r.strength * 0.4 * fade;
      r.mats[1].opacity = r.strength * 0.24 * fade;
      r.mats[2].opacity = r.strength * 0.3 * Math.pow(fade, 0.7);
    }

    for (let i = this.inkBlooms.length - 1; i >= 0; i--) {
      const b = this.inkBlooms[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.effectRoot.remove(b.mesh);
        b.mat.dispose();
        this.inkBlooms.splice(i, 1);
        continue;
      }
      const p = 1 - b.life / b.maxLife;
      b.mesh.scale.setScalar(lerp(b.fromScale, b.toScale, easeOutCubic(p)));
      b.mat.opacity = b.strength * 0.76 * Math.sin(Math.min(1, p * 1.08) * Math.PI);
    }
  }

  private addArcFlash(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    reach: number,
    arcDeg: number,
    color: THREE.ColorRepresentation,
    opacity = 0.55,
    life = 0.22,
  ): void {
    const yaw = Math.atan2(dirX, dirZ);
    const brushColor = new THREE.Color(color).lerp(new THREE.Color('#1e282b'), 0.32);
    // A thin dry-ink band plus a narrower coloured brush edge: a stroke, not a damage cone.
    const layers: Array<{
      color: THREE.ColorRepresentation;
      inner: number;
      y: number;
      scale: number;
      alpha: number;
      lifeScale: number;
    }> = [
      { color: '#1b2224', inner: 0.9, y: 0.054, scale: reach + 0.08, alpha: opacity * 0.46, lifeScale: 1.15 },
      { color: brushColor, inner: 0.84, y: 0.06, scale: reach + 0.16, alpha: opacity * 0.8, lifeScale: 1 },
    ];
    for (const layer of layers) {
      const mat = new THREE.MeshBasicMaterial({
        color: layer.color,
        transparent: true,
        opacity: layer.alpha,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.getArcBandGeometry(arcDeg, layer.inner), mat);
      mesh.position.set(x, layer.y, z);
      mesh.rotation.y = yaw;
      mesh.scale.set(layer.scale, 1, layer.scale);
      this.effectRoot.add(mesh);
      const l = life * layer.lifeScale;
      this.arcs.push({ mesh, mat, life: l, maxLife: l, opacity: layer.alpha });
    }
  }

  private updateEffects(dt: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.effectRoot.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const t = 1 - r.life / r.maxLife;
      r.mesh.scale.setScalar(lerp(r.fromScale, r.toScale, easeOutCubic(t)));
      r.mat.opacity = r.opacity * (1 - t) * (1 - t);
    }
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.life -= dt;
      if (a.life <= 0) {
        this.effectRoot.remove(a.mesh);
        a.mat.dispose();
        this.arcs.splice(i, 1);
        continue;
      }
      const t = 1 - a.life / a.maxLife;
      a.mat.opacity = a.opacity * (1 - t);
    }
  }

  private spawnFloat(
    text: string,
    x: number,
    y: number,
    z: number,
    color: string,
    scale = 1,
  ): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 512, 128);
    ctx.font = '700 62px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(4, 8, 12, 0.9)';
    ctx.strokeText(text, 256, 66);
    ctx.fillStyle = color;
    ctx.fillText(text, 256, 66);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(1.85 * scale, 0.4625 * scale, 1);
    sprite.renderOrder = 30;
    this.scene.add(sprite);
    this.floats.push({
      sprite,
      mat,
      tex,
      life: 0.95,
      maxLife: 0.95,
      baseX: x,
      baseY: y,
      baseZ: z,
      driftX: (Math.random() - 0.5) * 0.45,
    });
  }

  private updateFloats(dt: number): void {
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.scene.remove(f.sprite);
        f.mat.dispose();
        f.tex.dispose();
        this.floats.splice(i, 1);
        continue;
      }
      const t = 1 - f.life / f.maxLife;
      f.sprite.position.y = f.baseY + easeOutCubic(t) * 1.05;
      f.sprite.position.x = f.baseX + f.driftX * t;
      const fade = clamp(f.life / 0.38, 0, 1);
      f.mat.opacity = fade;
      const pop = 1 + Math.sin(Math.min(1, t * 5) * Math.PI) * 0.12;
      f.sprite.scale.set(1.85 * pop, 0.4625 * pop, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Public event mapping
  // ---------------------------------------------------------------------------

  onEvent(e: SimEvent): void {
    const x = typeof e.x === 'number' ? e.x : 0;
    const z = typeof e.z === 'number' ? e.z : 0;
    const y = typeof e.y === 'number' ? e.y : 1.2;
    const amount = typeof e.amount === 'number' ? e.amount : 0;
    const color = typeof e.color === 'string' ? e.color : '#ffe6a8';

    switch (e.type) {
      case 'swing': {
        const reach = typeof e.reach === 'number' ? e.reach : 2;
        const arcDeg = typeof e.arcDeg === 'number' ? e.arcDeg : 90;
        const dirX = typeof e.dirX === 'number' ? e.dirX : 1;
        const dirZ = typeof e.dirZ === 'number' ? e.dirZ : 0;
        const kind = e.kind as AttackKind | undefined;
        void kind;
        void arcDeg;
        this.spawnInkRipple(x, z, 0.72, 0.2, 1.25, 0.95);
        if (reach > 2.4) this.spawnInkBloom(x + dirX * reach * 0.5, z + dirZ * reach * 0.5, 0.4);
        break;
      }
      case 'hit': {
        const kind = typeof e.kind === 'string' ? e.kind : '';
        const heavy = e.heavy === true;
        if (kind === 'rope_tick') {
          this.burst(x, y, z, '#ffd08a', 3, 1.5, 0.35, 5.5, 0.28, 0.9);
          this.burst(x, y, z, color, 2, 1.2, 0.2, 5, 0.25, 0.8);
          break;
        }
        if (amount > 0) {
          this.spawnFloat(
            `-${Math.round(amount)}`,
            x,
            y + 0.5,
            z,
            heavy ? '#ffe6a8' : '#f7edd8',
            heavy ? 1.18 : 0.92,
          );
        }
        if (amount > 0) {
          this.burst(x, y, z, '#ffe2a6', heavy ? 12 : 7, heavy ? 4.4 : 3.2, 0.65, 7, 0.48, 1.25);
          this.burst(x, y, z, color, heavy ? 7 : 4, heavy ? 3.6 : 2.6, 0.4, 6, 0.38, 1.0);
          this.burst(x, y, z, '#1d2527', heavy ? 9 : 5, heavy ? 3.4 : 2.4, 0.35, 6.5, 0.4, 0.8);
          this.addRing(x, z, color, 0.3, heavy ? 1.2 : 0.8, heavy ? 0.36 : 0.28, 0.55);
          this.spawnInkRipple(x, z, heavy ? 1.35 : 1.0, 0.26, 1.65, 1.25);
          if (heavy || amount >= 18) this.spawnInkBloom(x, z, heavy ? 1.1 : 0.8);
          this.addShake(heavy ? clamp(0.1 + amount * 0.005, 0.1, 0.26) : 0.045 + amount * 0.002);
        } else if (e.weapon === 'none') {
          this.burst(x, 1.0, z, '#c6b8a1', 7, 2.2, 0.3, 4.2, 0.38, 0.5);
          this.addRing(x, z, '#fff0cf', 0.25, 0.7, 0.24, 0.42);
        }
        break;
      }
      case 'block': {
        this.burst(x, y, z, '#a7c9ce', 7, 3.0, 0.55, 6, 0.34, 1.2);
        this.addRing(x, z, '#7fb0b8', 0.25, 0.68, 0.25, 0.5);
        this.spawnFloat(e.exhausted === true ? `力竭格挡 -${Math.round((e.chip as number) ?? 0)}` : '格挡', x, y + 0.45, z, e.exhausted === true ? '#ffd58a' : '#d9f1f4', 0.72);
        this.spawnInkRipple(x, z, 0.8, 0.2, 1.3, 0.95);
        break;
      }
      case 'guardBreak': {
        this.burst(x, y, z, '#d99a55', 15, 4.8, 0.75, 6.5, 0.5, 1.25);
        this.burst(x, y, z, '#1d2527', 10, 3.6, 0.6, 6.5, 0.45, 0.8);
        this.addRing(x, z, '#c47d36', 0.3, 1.35, 0.4, 0.7);
        this.spawnFloat('破防', x, y + 0.55, z, '#ffd7a0', 1.05);
        this.spawnInkRipple(x, z, 1.25, 0.24, 1.6, 1.3);
        this.spawnInkBloom(x, z, 0.8);
        this.addShake(0.2);
        break;
      }
      case 'dodge': {
        this.burst(x, 0.5, z, color, 5, 1.4, 0.25, 3.5, 0.3, 0.7);
        this.addRing(x, z, color, 0.25, 0.75, 0.24, 0.28);
        this.spawnInkRipple(x, z, 0.85, 0.2, 1.7, 0.95);
        break;
      }
      case 'blockRecoil': {
        this.burst(x, y, z, '#ffd58a', 6, 2.6, 0.5, 6, 0.3, 1);
        this.addRing(x, z, '#d99a55', 0.25, 1.0, 0.3, 0.55);
        this.spawnFloat('被弹开', x, y + 0.5, z, '#ffd7a0', 0.8);
        this.spawnInkRipple(x, z, 1, 0.2, 1.5, 1.1);
        break;
      }
      case 'shieldKnockdown': {
        this.burst(x, y, z, '#ffd58a', 8, 3, 0.5, 6, 0.3, 1);
        this.addRing(x, z, '#ffd58a', 0.3, 1.1, 0.3, 0.6);
        this.spawnFloat(e.reason === 'guard' ? '格挡击落' : '击落', x, y + 0.5, z, '#ffd7a0', 0.8);
        break;
      }
      case 'chargeStart': {
        this.addRing(x, z, color, 0.3, 1.4, 0.3, 0.5);
        this.spawnFloat('盾撞', x, 1.9, z, '#d9f1f4', 0.8);
        break;
      }
      case 'chargeEnd': {
        this.spawnInkRipple(x, z, 1.4, 0.25, 1.6, 1.2);
        break;
      }
      case 'bleedStart': {
        this.burst(x, y, z, '#b3261e', 7, 2.4, 0.5, 5, 0.25, 1);
        this.spawnFloat(`流血 ×${(e.stacks as number) ?? 1}`, x, y + 0.7, z, '#ff8f86', 0.85);
        break;
      }
      case 'guardStart':
      case 'guardUp': {
        this.addRing(x, z, color, 0.2, e.type === 'guardUp' ? 0.7 : 0.45, 0.2, 0.3);
        break;
      }
      case 'noStamina': {
        this.spawnFloat(e.reason === 'throw' ? '力竭 · 无法投掷' : '体力不足', x, 1.95, z, '#ffd58a', 0.8);
        break;
      }
      case 'knifeStick': {
        this.burst(x, y, z, '#ff6c5c', 5, 2.1, 0.5, 7, 0.3, 0.95);
        this.burst(x, y, z, '#ffd9c2', 3, 2.6, 0.5, 6, 0.25, 1.1);
        if (amount > 0) {
          this.spawnFloat(`飞刀 ×${amount}`, x, y + 0.58, z, '#ffb8a4', 0.65);
        }
        break;
      }
      case 'pullStart': {
        this.burst(x, 1.0, z, '#b55a54', 3, 1.0, 0.3, 5, 0.25, 0.6);
        break;
      }
      case 'pull': {
        this.burst(x, 1.1, z, '#a3313f', 8, 2.0, 0.45, 7, 0.45, 0.9);
        break;
      }
      case 'hpLoss': {
        const text = typeof e.text === 'string' ? e.text : `-${amount}`;
        if (text) this.spawnFloat(text, x, y + 0.4, z, '#ff7a69', 0.84);
        this.burst(x, 1.0, z, '#b33b3f', 5, 1.6, 0.35, 6, 0.35, 0.95);
        this.addRing(x, z, '#ff6c5c', 0.22, 0.64, 0.24, 0.4);
        break;
      }
      case 'knockback': {
        this.burst(x, 0.45, z, '#c6b8a1', 6, 1.9, 0.25, 4, 0.35, 0.45);
        break;
      }
      case 'throw': {
        this.burst(x, y, z, color, 4, 1.8, 0.25, 3, 0.25, 0.8);
        break;
      }
      case 'land': {
        this.burst(x, 0.2, z, '#c8b390', 5, 1.2, 0.25, 3.5, 0.35, 0.45);
        this.addRing(x, z, '#d8be8d', 0.2, 0.55, 0.26, 0.22);
        this.spawnInkRipple(x, z, 0.9, 0.2, 1.35, 1.0);
        break;
      }
      case 'pickup': {
        const weapon = e.weapon as WeaponId | undefined;
        // Thrown-knife pickups are frequent and already obvious from the ammo pips;
        // only announce full weapon swaps to avoid overlapping text in busy fights.
        if (weapon && weapon !== 'knives') {
          this.spawnFloat(`拾取 · ${WEAPON_DEFS[weapon]?.name ?? ''}`, x, 1.95, z, '#f1dfb8', 0.62);
        }
        this.addRing(x, z, weapon === 'knives' ? '#dff8ff' : color, 0.2, 0.62, 0.28, 0.34);
        this.burst(x, 0.4, z, weapon === 'knives' ? '#dff8ff' : color, 4, 1.3, 0.3, 3, 0.3, 0.65);
        this.spawnInkRipple(x, z, 0.65, 0.18, 1.1, 0.9);
        break;
      }
      case 'shieldMode': {
        const text = typeof e.text === 'string' ? e.text : '';
        if (text) this.spawnFloat(text, x, (typeof e.y === 'number' ? e.y : 1.7) + 0.35, z, e.mode === 'ricochet' ? '#ffb347' : color, 0.82);
        this.addRing(x, z, e.mode === 'ricochet' ? '#ffb347' : color, 0.24, 0.72, 0.28, 0.38);
        this.burst(x, 0.9, z, e.mode === 'ricochet' ? '#ffb347' : color, 5, 2.2, 0.5, 4, 0.3, 0.9);
        break;
      }
      case 'shieldBounce': {
        this.burst(x, y, z, '#ffd089', 12, 3.8, 0.65, 6, 0.34, 1.25);
        this.burst(x, y, z, '#ffb347', 5, 2.6, 0.4, 5, 0.28, 1.1);
        this.addRing(x, z, '#ffb347', 0.22, 0.75, 0.24, 0.48);
        this.spawnInkRipple(x, z, 0.9, 0.22, 1.5, 1.0);
        this.addShake(0.075);
        break;
      }
      case 'shieldCatch': {
        this.addRing(x, z, color, 0.22, 0.75, 0.28, 0.4);
        this.burst(x, 1.0, z, color, 5, 1.4, 0.4, 3, 0.3, 0.85);
        break;
      }
      case 'death': {
        this.burst(x, y, z, color, 22, 4.8, 0.8, 6.5, 0.7, 1.0);
        this.addRing(x, z, color, 0.35, 1.7, 0.55, 0.58);
        this.spawnFloat(typeof e.text === 'string' ? e.text : '倒下', x, 2.15, z, color, 1.0);
        this.spawnInkRipple(x, z, 1.8, 0.3, 1.9, 1.7);
        this.spawnInkBloom(x, z, 1.4);
        this.addShake(0.22);
        break;
      }
      case 'attackStart': {
        // A tiny anticipation puff helps sell the startup.
        this.burst(x, 0.5, z, '#bfb19c', 2, 0.6, 0.15, 2, 0.25, 0.35);
        break;
      }
      case 'roundEnd':
      case 'matchEnd':
      case 'roundStart':
      case 'roundIntro': {
        break;
      }
      default:
        break;
    }
  }

  addShake(amount: number): void {
    this.shake = Math.min(0.35, Math.max(this.shake, amount));
  }

  // ---------------------------------------------------------------------------
  // Input math / resize
  // ---------------------------------------------------------------------------

  worldToScreen(x: number, y: number, z: number): { x: number; y: number } {
    this.tmpV1.set(x, y, z).project(this.camera);
    return {
      x: (this.tmpV1.x * 0.5 + 0.5) * window.innerWidth,
      y: (-this.tmpV1.y * 0.5 + 0.5) * window.innerHeight,
    };
  }

  screenToGround(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-5) return null;
    const t = -ray.origin.y / ray.direction.y;
    if (t <= 0) return null;
    const x = ray.origin.x + ray.direction.x * t;
    const z = ray.origin.z + ray.direction.z * t;
    return { x, z };
  }

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = aspect;
    const fit = Math.max(1, 1.6 / aspect);
    this.baseCamPos.set(0, 30 * fit, 12 * fit);
    this.camera.fov = FOV_BASE * Math.min(1.12, Math.sqrt(fit));
    this.camera.updateProjectionMatrix();
    this.updateCamera();
  };
}
