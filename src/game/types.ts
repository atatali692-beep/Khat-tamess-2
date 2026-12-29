import grandWarzoneImg from '../assets/images/grand_warzone_map_1798468245284.jpg';
import desertCanyonImg from '../assets/images/desert_canyon_map_1798468999956.jpg';
import urbanCityImg from '../assets/images/urban_city_map_1798468999983.jpg';
import winterFrontImg from '../assets/images/winter_front_map_1798469001719.jpg';
import emblemRedImg from '../assets/images/emblem_red_faction_1798467400537.jpg';
import emblemBlueImg from '../assets/images/emblem_blue_faction_1798467400862.jpg';

export type Team = 'red' | 'blue';
export type UnitType = 'infantry' | 'rpg' | 'apc' | 'tank' | 'sam' | 'artillery' | 'heli' | 'jet';
export type GamePhase =
  | 'LOBBY'
  | 'PREP_STAGING'
  | 'WARMUP'
  | 'BATTLE'
  | 'DESPERATE_DEFENSE'
  | 'VICTORY_COUNTDOWN'
  | 'PAUSED';
export type LayoutMode = '16:9' | '9:16';
export type MapId = 'valley' | 'desert' | 'urban' | 'winter';
export type LightingMode = 'day' | 'night';
export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
export type AdapterMode = 'auto' | 'tikfinity' | 'custom';

export interface MapMeta {
  id: MapId;
  labelAr: string;
  src: string;
  hasRiver: boolean;
  riverCenterX: number; // virtual X center for water splashes
  riverHalfWidth: number;
  dustColor: string;
  ambientTint: string;
}

export const MAP_CATALOG: Record<MapId, MapMeta> = {
  valley: {
    id: 'valley',
    labelAr: 'الوادي النهري',
    src: grandWarzoneImg,
    hasRiver: true,
    riverCenterX: 1085,
    riverHalfWidth: 110,
    dustColor: '#9c8f73',
    ambientTint: 'rgba(10, 14, 12, 0.20)',
  },
  desert: {
    id: 'desert',
    labelAr: 'الصحراء الكبرى',
    src: desertCanyonImg,
    hasRiver: false,
    riverCenterX: 0,
    riverHalfWidth: 0,
    dustColor: '#c9a671',
    ambientTint: 'rgba(28, 18, 6, 0.16)',
  },
  urban: {
    id: 'urban',
    labelAr: 'المدينة المدمّرة',
    src: urbanCityImg,
    hasRiver: false,
    riverCenterX: 0,
    riverHalfWidth: 0,
    dustColor: '#a8a29e',
    ambientTint: 'rgba(12, 16, 20, 0.24)',
  },
  winter: {
    id: 'winter',
    labelAr: 'الجبهة الثلجية',
    src: winterFrontImg,
    hasRiver: true,
    riverCenterX: 960,
    riverHalfWidth: 96,
    dustColor: '#cbd5e1',
    ambientTint: 'rgba(14, 24, 38, 0.16)',
  },
};

export const MAP_ORDER: MapId[] = ['valley', 'desert', 'urban', 'winter'];

export const MAP_ASSETS = {
  redEmblem: emblemRedImg,
  blueEmblem: emblemBlueImg,
} as const;

export interface UnitSpec {
  type: UnitType;
  labelAr: string;
  shortAr: string;
  tierLabel: string;
  hp: number;
  damage: number;
  range: number;
  speed: number;
  fireRate: number;
  splashRadius: number;
  radius: number;
  spawnCount: number;
  airUnit: boolean;
  antiAirOnly?: boolean;
  coinWeight: number;
  defaultMinCoins: number;
  defaultGiftHint: string;
}

export const UNIT_ORDER: UnitType[] = [
  'infantry',
  'rpg',
  'apc',
  'tank',
  'sam',
  'artillery',
  'heli',
  'jet',
];

export const UNIT_SPECS: Record<UnitType, UnitSpec> = {
  infantry: {
    type: 'infantry',
    labelAr: 'فصيل مشاة',
    shortAr: 'مشاة',
    tierLabel: 'خفيف',
    hp: 80,
    damage: 11,
    range: 255,
    speed: 96,
    fireRate: 2.9,
    splashRadius: 0,
    radius: 9,
    spawnCount: 5,
    airUnit: false,
    coinWeight: 1,
    defaultMinCoins: 1,
    defaultGiftHint: 'Rose / لايك',
  },
  rpg: {
    type: 'rpg',
    labelAr: 'مضاد دروع RPG',
    shortAr: 'RPG',
    tierLabel: 'قناص دروع',
    hp: 72,
    damage: 92,
    range: 345,
    speed: 82,
    fireRate: 0.65,
    splashRadius: 42,
    radius: 10,
    spawnCount: 3,
    airUnit: false,
    coinWeight: 4,
    defaultMinCoins: 3,
    defaultGiftHint: 'GG / Ice Cream',
  },
  apc: {
    type: 'apc',
    labelAr: 'مدرّعة قتال IFV',
    shortAr: 'مدرّعة',
    tierLabel: 'متوسط',
    hp: 360,
    damage: 23,
    range: 350,
    speed: 80,
    fireRate: 5.2,
    splashRadius: 18,
    radius: 22,
    spawnCount: 1,
    airUnit: false,
    coinWeight: 10,
    defaultMinCoins: 5,
    defaultGiftHint: 'Finger Heart / Doughnut',
  },
  tank: {
    type: 'tank',
    labelAr: 'دبابة قتال رئيسية',
    shortAr: 'دبابة',
    tierLabel: 'ثقيل',
    hp: 880,
    damage: 145,
    range: 460,
    speed: 54,
    fireRate: 0.72,
    splashRadius: 72,
    radius: 30,
    spawnCount: 1,
    airUnit: false,
    coinWeight: 40,
    defaultMinCoins: 25,
    defaultGiftHint: 'Perfume / Hat',
  },
  sam: {
    type: 'sam',
    labelAr: 'دفاع جوي SAM',
    shortAr: 'دفاع جوي',
    tierLabel: 'اعتراض',
    hp: 410,
    damage: 180,
    range: 760,
    speed: 44,
    fireRate: 0.85,
    splashRadius: 48,
    radius: 26,
    spawnCount: 1,
    airUnit: false,
    antiAirOnly: true,
    coinWeight: 55,
    defaultMinCoins: 45,
    defaultGiftHint: 'Cap / Crown',
  },
  artillery: {
    type: 'artillery',
    labelAr: 'راجمة صواريخ MLRS',
    shortAr: 'راجمة',
    tierLabel: 'قصف بعيد',
    hp: 420,
    damage: 125,
    range: 920,
    speed: 38,
    fireRate: 0.24,
    splashRadius: 96,
    radius: 28,
    spawnCount: 1,
    airUnit: false,
    coinWeight: 85,
    defaultMinCoins: 75,
    defaultGiftHint: 'Bouquet / Boxing',
  },
  heli: {
    type: 'heli',
    labelAr: 'مروحية هجومية',
    shortAr: 'مروحية',
    tierLabel: 'جوي',
    hp: 560,
    damage: 62,
    range: 480,
    speed: 118,
    fireRate: 1.95,
    splashRadius: 48,
    radius: 30,
    spawnCount: 1,
    airUnit: true,
    coinWeight: 120,
    defaultMinCoins: 100,
    defaultGiftHint: 'Galaxy / Confetti',
  },
  jet: {
    type: 'jet',
    labelAr: 'غارة مقاتلة نفاثة',
    shortAr: 'غارة جوية',
    tierLabel: 'حاسم',
    hp: 1150, // high hp so multiple SAM hits can dramatically intercept a jet!
    damage: 275,
    range: 140,
    speed: 1020,
    fireRate: 1,
    splashRadius: 140,
    radius: 38,
    spawnCount: 1,
    airUnit: true,
    coinWeight: 320,
    defaultMinCoins: 300,
    defaultGiftHint: 'Lion / Universe',
  },
};

export interface GiftTierRule {
  unit: UnitType;
  minCoins: number;
  customGiftNames: string;
  forceTeam?: 'auto' | Team;
}

export const BASE_MAX_HP = 12000;
export type InitialArmyPreset = 'empty' | 'small' | 'medium';

export interface GameSettings {
  wsUrl: string;
  adapterMode: AdapterMode;
  redTeamName: string;
  blueTeamName: string;
  redKeywords: string;
  blueKeywords: string;
  likesPerSquad: number;
  autoSkirmish: boolean;
  desperateDefense: boolean;
  roundRestartSeconds: number;
  prepSeconds: number;
  initialArmyPreset: InitialArmyPreset;
  maxActiveUnits: number;
  volume: number;
  muted: boolean;
  musicVolume: number;
  musicMuted: boolean;
  showSenderNames: boolean;
  layoutMode: LayoutMode;
  mapId: MapId;
  rotateMaps: boolean;
  lightingMode: LightingMode;
  giftRules: GiftTierRule[];
}

export const DEFAULT_SETTINGS: GameSettings = {
  wsUrl: 'ws://127.0.0.1:21213/',
  adapterMode: 'auto',
  redTeamName: 'الفريق الأحمر',
  blueTeamName: 'الفريق الأزرق',
  redKeywords: '1,احمر,أحمر,red,r',
  blueKeywords: '2,ازرق,أزرق,blue,b',
  likesPerSquad: 20,
  autoSkirmish: true,
  desperateDefense: true,
  roundRestartSeconds: 8,
  prepSeconds: 120,
  initialArmyPreset: 'small',
  maxActiveUnits: 400,
  volume: 0.78,
  muted: false,
  musicVolume: 0.34,
  musicMuted: false,
  showSenderNames: true,
  layoutMode: '16:9',
  mapId: 'valley',
  rotateMaps: true,
  lightingMode: 'day',
  giftRules: [
    { unit: 'jet', minCoins: 300, customGiftNames: 'lion,universe,falcon,أسد', forceTeam: 'auto' },
    { unit: 'heli', minCoins: 100, customGiftNames: 'galaxy,confetti,helicopter,مروحية', forceTeam: 'auto' },
    { unit: 'artillery', minCoins: 75, customGiftNames: 'rocket,bouquet,راجمة', forceTeam: 'auto' },
    { unit: 'sam', minCoins: 45, customGiftNames: 'crown,shield,دفاع', forceTeam: 'auto' },
    { unit: 'tank', minCoins: 25, customGiftNames: 'perfume,hat,tank,دبابة', forceTeam: 'auto' },
    { unit: 'apc', minCoins: 5, customGiftNames: 'doughnut,heart,مدرعة', forceTeam: 'auto' },
    { unit: 'rpg', minCoins: 3, customGiftNames: 'ice,gg,rpg', forceTeam: 'auto' },
    { unit: 'infantry', minCoins: 1, customGiftNames: 'rose,وردة', forceTeam: 'auto' },
  ],
};

export interface SpawnCommand {
  team: Team;
  unit: UnitType;
  count: number;
  sender: string;
  source: 'manual' | 'tiktok_gift' | 'tiktok_like' | 'tiktok_chat' | 'bot' | 'custom_ws' | 'sim';
  coins?: number;
  giftName?: string;
  avatarUrl?: string;
}

export interface BattleFeedItem {
  id: number;
  team: Team;
  unit: UnitType;
  count: number;
  sender: string;
  text: string;
  timestamp: number;
  isMajor: boolean;
}

export interface MvpEntry {
  name: string;
  score: number;
  avatarUrl?: string;
}

export interface MegaAlert {
  id: number;
  team: Team;
  sender: string;
  unitLabel: string;
  giftName?: string;
  avatarUrl?: string;
  expiresAt: number;
}

export interface MatchStats {
  redWins: number;
  blueWins: number;
  roundNumber: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  mapId: MapId;
  lightingMode: LightingMode;
  redBaseHp: number;
  redBaseMaxHp: number;
  blueBaseHp: number;
  blueBaseMaxHp: number;
  redUnits: number;
  blueUnits: number;
  redTotalUnits: number;
  blueTotalUnits: number;
  redWins: number;
  blueWins: number;
  roundNumber: number;
  roundSeconds: number;
  prepCountdown: number;
  prepDuration: number;
  redReserveCount: number;
  blueReserveCount: number;
  redKills?: number;
  blueKills?: number;
  restartCountdown: number;
  winner: Team | null;
  desperateTeam: Team | null;
  redMvp: MvpEntry | null;
  blueMvp: MvpEntry | null;
  topRed: MvpEntry[];
  topBlue: MvpEntry[];
  megaAlert: MegaAlert | null;
  queueDepth: number;
  feed: BattleFeedItem[];
  activeViewerCount: number;
  recentWinnerBanner: boolean;
}

export const WORLD_WIDTH = 1920;
export const WORLD_HEIGHT = 1080;

export const LANE_Y = [195, 365, 540, 715, 885] as const;

export const RED_BASE_POS = { x: 174, y: 540 };
export const BLUE_BASE_POS = { x: 1746, y: 540 };

export const RED_TURRET_POS = [
  { x: 278, y: 235 },
  { x: 326, y: 540 },
  { x: 278, y: 845 },
] as const;

export const BLUE_TURRET_POS = [
  { x: 1642, y: 235 },
  { x: 1594, y: 540 },
  { x: 1642, y: 845 },
] as const;

export interface MapStructure {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  kind: 'bunker' | 'depot' | 'sandbag' | 'watchtower' | 'ruin';
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

export function createInitialStructures(): MapStructure[] {
  const defs: Omit<MapStructure, 'id' | 'hp' | 'maxHp' | 'destroyed'>[] = [
    // Left midfield fortified line
    { x: 520, y: 265, w: 62, h: 38, angle: 0.1, kind: 'bunker' },
    { x: 585, y: 540, w: 78, h: 48, angle: -0.04, kind: 'depot' },
    { x: 525, y: 805, w: 60, h: 36, angle: -0.14, kind: 'bunker' },
    { x: 660, y: 390, w: 36, h: 36, angle: 0, kind: 'watchtower' },
    { x: 430, y: 420, w: 84, h: 18, angle: 0.88, kind: 'sandbag' },
    { x: 440, y: 665, w: 84, h: 18, angle: -0.82, kind: 'sandbag' },

    // Center contested village compounds
    { x: 915, y: 255, w: 72, h: 46, angle: 0.08, kind: 'ruin' },
    { x: 1005, y: 685, w: 74, h: 48, angle: -0.12, kind: 'ruin' },
    { x: 955, y: 465, w: 76, h: 18, angle: 1.48, kind: 'sandbag' },

    // Right midfield fortified line
    { x: 1400, y: 265, w: 62, h: 38, angle: -0.1, kind: 'bunker' },
    { x: 1335, y: 540, w: 78, h: 48, angle: 0.05, kind: 'depot' },
    { x: 1395, y: 805, w: 60, h: 36, angle: 0.14, kind: 'bunker' },
    { x: 1260, y: 690, w: 36, h: 36, angle: 0, kind: 'watchtower' },
    { x: 1490, y: 420, w: 84, h: 18, angle: -0.88, kind: 'sandbag' },
    { x: 1480, y: 665, w: 84, h: 18, angle: 0.82, kind: 'sandbag' },
  ];

  return defs.map((d, idx) => {
    const maxHp =
      d.kind === 'depot' ? 620 : d.kind === 'bunker' ? 540 : d.kind === 'ruin' ? 480 : 340;
    return {
      ...d,
      id: idx + 1,
      hp: maxHp,
      maxHp,
      destroyed: false,
    };
  });
}
