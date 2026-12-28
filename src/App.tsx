import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Eye,
  EyeOff,
  Monitor,
  Moon,
  Settings,
  Smartphone,
  Sun,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AssetDiscoveryModal } from './components/AssetDiscoveryModal';
import { ControlDeck } from './components/ControlDeck';
import { NextGenHudOverlay } from './components/NextGenHudOverlay';
import { SettingsModal } from './components/SettingsModal';
import { saveAssetToLibrary } from './engine/assets/assetLibraryDb';
import type { UnitAssetManifestEntry } from './engine/assets/assetRegistry';
import type { AssetCategoryFilter, AssetSlotId } from './engine/assets/discoveryTypes';
import { importLocalModelFile } from './engine/assets/glbImporter';
import { saveSlotToProjectFiles } from './engine/assets/projectSync';
import { NextGenMilitaryEngine } from './engine/NextGenEngine';
import type { NextGenCameraPreset } from './engine/rendering/instancedRenderer';
import type { BuildingSlotManifestEntry } from './engine/rendering/theaterEnvironment';
import {
  THEATER_D,
  THEATER_W,
  HIGHWAY_Z,
  HQ_X,
  DEFENSE_LINE_1_X,
  DEFENSE_LINE_2_X,
  theaterHasRiver,
  theaterRiverCenterX,
} from './engine/simulation/theaterLayout';
import type {
  BattleDoctrine,
  BenchmarkReport,
  RenderTelemetry,
  SimTelemetry,
} from './engine/simulation/types';
import { TikTokBridgeAdapter } from './game/adapter';
import { TacticalAudioMixer } from './game/audio';
import { BASE_MAX_HP, MilitaryBattleEngine } from './game/engine';
import { loadSettings, loadStats, saveSettings, saveStats } from './game/storage';
import {
  ConnectionStatus,
  GameSettings,
  HudSnapshot,
  MAP_ASSETS,
  MAP_CATALOG,
  MapId,
  MvpEntry,
  Team,
  UnitType,
} from './game/types';
import {
  CameraPresetId,
  MilitaryBattleEngine3D,
  RadarSnapshot,
  WORLD_3D_D,
  WORLD_3D_W,
} from './game3d/battleEngine3d';
import { BLUE_BASES, BRIDGE_Z, mapHasRiver, RED_BASES, riverCenterAtZ } from './game3d/terrain';

type ActiveEngine = MilitaryBattleEngine | MilitaryBattleEngine3D | NextGenMilitaryEngine;

const CAMERA_PRESET_BUTTONS: { id: CameraPresetId; label: string }[] = [
  { id: 'director', label: 'المخرج الذكي' },
  { id: 'overview', label: 'نظرة شاملة' },
  { id: 'frontline', label: 'أعنف اشتباك' },
  { id: 'red_base', label: 'القاعدة الحمراء' },
  { id: 'red_airbase', label: 'مطار الأحمر' },
  { id: 'blue_base', label: 'القاعدة الزرقاء' },
  { id: 'blue_airbase', label: 'مطار الأزرق' },
  { id: 'ground', label: 'لقطة أرضية' },
  { id: 'tour', label: 'جولة تلقائية' },
];

const NEXTGEN_QUICK_CAMERAS: { id: NextGenCameraPreset; label: string }[] = [
  { id: 'director', label: 'المخرج الذكي' },
  { id: 'frontline', label: 'أعنف اشتباك' },
  { id: 'overview', label: 'نظرة شاملة' },
  { id: 'red_hq', label: 'قيادة الأحمر' },
  { id: 'blue_hq', label: 'قيادة الأزرق' },
  { id: 'north_flank', label: 'شمال' },
  { id: 'south_flank', label: 'جنوب' },
];

const INITIAL_HUD: HudSnapshot = {
  phase: 'LOBBY',
  mapId: 'valley',
  lightingMode: 'day',
  redBaseHp: BASE_MAX_HP,
  redBaseMaxHp: BASE_MAX_HP,
  blueBaseHp: BASE_MAX_HP,
  blueBaseMaxHp: BASE_MAX_HP,
  redUnits: 0,
  blueUnits: 0,
  redReserveCount: 0,
  blueReserveCount: 0,
  redTotalUnits: 0,
  blueTotalUnits: 0,
  redWins: 0,
  blueWins: 0,
  roundNumber: 1,
  roundSeconds: 0,
  prepCountdown: 120,
  prepDuration: 120,
  restartCountdown: 0,
  winner: null,
  desperateTeam: null,
  redMvp: null,
  blueMvp: null,
  topRed: [],
  topBlue: [],
  megaAlert: null,
  queueDepth: 0,
  feed: [],
  activeViewerCount: 0,
  recentWinnerBanner: false,
};

const SIM_NAMES = [
  'أبو_فهد',
  'سارة_لايف',
  'خالد_البطل',
  'نور_الهدى',
  'الزعيم_علي',
  'ريم_تيك',
  'طارق_حرب',
  'لينا_ستار',
  'عمر_القناص',
  'يزن_الأسد',
];

function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ContributorAvatar({ entry, team }: { entry: MvpEntry; team: Team }) {
  const ring = team === 'red' ? 'border-red-500/60 bg-red-950/60 text-red-200' : 'border-blue-500/60 bg-blue-950/60 text-blue-200';
  if (entry.avatarUrl) {
    return (
      <img
        src={entry.avatarUrl}
        alt={entry.name}
        referrerPolicy="no-referrer"
        className={`h-6 w-6 rounded-full border object-cover ${ring}`}
      />
    );
  }
  return (
    <span
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${ring}`}
    >
      {entry.name.slice(0, 1)}
    </span>
  );
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mount3dRef = useRef<HTMLDivElement | null>(null);
  const radarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ActiveEngine | null>(null);
  const engine3dRef = useRef<MilitaryBattleEngine3D | null>(null);
  const nextGenRef = useRef<NextGenMilitaryEngine | null>(null);
  const audioRef = useRef<TacticalAudioMixer | null>(null);
  const adapterRef = useRef<TikTokBridgeAdapter | null>(null);

  const [renderMode, setRenderMode] = useState<'nextgen' | '3d' | '2d'>('nextgen');
  const [simTelemetry, setSimTelemetry] = useState<SimTelemetry | null>(null);
  const [renderTelemetry, setRenderTelemetry] = useState<RenderTelemetry | null>(null);
  const [assetManifest, setAssetManifest] = useState<UnitAssetManifestEntry[]>([]);
  const [buildingManifest, setBuildingManifest] = useState<BuildingSlotManifestEntry[]>([]);
  const [benchActive, setBenchActive] = useState(false);
  const [benchProgress, setBenchProgress] = useState(0);
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null);
  const [redDoctrine, setRedDoctrine] = useState<BattleDoctrine>('balanced');
  const [blueDoctrine, setBlueDoctrine] = useState<BattleDoctrine>('balanced');
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [discoveryUnit, setDiscoveryUnit] = useState<AssetSlotId>('infantry');
  const [discoveryCategory, setDiscoveryCategory] = useState<AssetCategoryFilter | undefined>(undefined);
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('director');
  const [nextGenCamPreset, setNextGenCamPreset] = useState<NextGenCameraPreset>('director');
  const [directorLabel, setDirectorLabel] = useState<string | null>('المخرج الذكي: متابعة الجبهة');
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [hud, setHud] = useState<HudSnapshot>(() => {
    const s = loadStats();
    const loaded = loadSettings();
    return {
      ...INITIAL_HUD,
      mapId: loaded.mapId,
      lightingMode: loaded.lightingMode,
      redWins: s.redWins,
      blueWins: s.blueWins,
      roundNumber: s.roundNumber,
    };
  });
  const [streamerMode, setStreamerMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [connectionDetail, setConnectionDetail] = useState('غير متصل');
  const [bridgeLogs, setBridgeLogs] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [simActive, setSimActive] = useState(false);
  const [prepMinutes, setPrepMinutes] = useState<1 | 2 | 3>(2);

  // Initialize audio & TikTok adapter once
  useEffect(() => {
    const audio = new TacticalAudioMixer();
    const initialSettings = loadSettings();
    audio.configure(
      initialSettings.volume,
      initialSettings.muted,
      initialSettings.musicVolume,
      initialSettings.musicMuted
    );
    audioRef.current = audio;

    const pushLog = (line: string) => {
      const time = new Date().toLocaleTimeString('ar-EG', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setBridgeLogs((prev) => [`[${time}] ${line}`, ...prev].slice(0, 18));
    };

    const adapter = new TikTokBridgeAdapter(initialSettings, {
      onSpawn: (cmd) => engineRef.current?.enqueueSpawn(cmd),
      onMapVote: (mapId) => {
        engineRef.current?.setMap(mapId);
        setSettings((prev) => {
          const next = { ...prev, mapId };
          saveSettings(next);
          return next;
        });
      },
      onStatusChange: (status, detail) => {
        setConnectionStatus(status);
        setConnectionDetail(detail);
      },
      onLog: pushLog,
    });
    adapterRef.current = adapter;

    return () => {
      adapter.disconnect(true);
      audio.dispose();
      adapterRef.current = null;
      audioRef.current = null;
    };
  }, []);

  // Initialize either Three.js 3D Engine (default) or 2D Canvas Engine fallback
  useEffect(() => {
    const audio = audioRef.current;
    const adapter = adapterRef.current;
    if (!audio || !adapter) return;

    const currentSettings = loadSettings();
    const currentStats = loadStats();

    if (renderMode === 'nextgen') {
      const mount = mount3dRef.current;
      if (!mount) return;
      try {
        const ng = new NextGenMilitaryEngine(mount, currentSettings, currentStats, audio, {
          onHudUpdate: (snapshot) => setHud(snapshot),
          onStatsChange: (stats) => saveStats(stats),
          onTelemetry: (st, rt, manifest, bldManifest) => {
            setSimTelemetry(st);
            setRenderTelemetry(rt);
            setAssetManifest(manifest);
            setBuildingManifest(bldManifest);
          },
          onBenchmarkProgress: (active, progress, report) => {
            setBenchActive(active);
            setBenchProgress(progress);
            if (report) setBenchReport(report);
          },
          onRadarUpdate: (radar) => {
            const rc = radarCanvasRef.current;
            if (!rc) return;
            const ctx = rc.getContext('2d');
            if (!ctx) return;
            const w = rc.width;
            const h = rc.height;
            const toX = (wx: number) => ((wx + THEATER_W * 0.5) / THEATER_W) * w;
            const toY = (wz: number) => ((wz + THEATER_D * 0.5) / THEATER_D) * h;

            ctx.fillStyle = radar.mapId === 'desert' ? '#261f14' : radar.mapId === 'winter' ? '#16202a' : radar.mapId === 'urban' ? '#171b1e' : '#111a14';
            ctx.fillRect(0, 0, w, h);

            if (theaterHasRiver(radar.mapId)) {
              ctx.strokeStyle = radar.mapId === 'winter' ? '#4d7796' : '#1d5678';
              ctx.lineWidth = 4;
              ctx.beginPath();
              for (let z = -THEATER_D * 0.5; z <= THEATER_D * 0.5; z += 60) {
                const px = toX(theaterRiverCenterX(z, radar.mapId));
                const py = toY(z);
                if (z === -THEATER_D * 0.5) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.stroke();
            }

            ctx.strokeStyle = '#3b4248';
            ctx.lineWidth = 1.5;
            for (const hz of HIGHWAY_Z) {
              const py = toY(hz);
              ctx.beginPath();
              ctx.moveTo(toX(-HQ_X), py);
              ctx.lineTo(toX(HQ_X), py);
              ctx.stroke();
            }

            // Rear HQ & Defense Lines (Army IN FRONT protecting Rear HQ!)
            for (const [dir, col] of [[-1, '#dc2626'], [1, '#2563eb']] as const) {
              ctx.fillStyle = col;
              ctx.fillRect(toX(dir * HQ_X) - 5, toY(0) - 9, 10, 18);
              ctx.strokeStyle = col;
              ctx.lineWidth = 1;
              ctx.globalAlpha = 0.55;
              ctx.beginPath();
              ctx.moveTo(toX(dir * DEFENSE_LINE_1_X), toY(-760));
              ctx.lineTo(toX(dir * DEFENSE_LINE_1_X), toY(760));
              ctx.moveTo(toX(dir * DEFENSE_LINE_2_X), toY(-700));
              ctx.lineTo(toX(dir * DEFENSE_LINE_2_X), toY(700));
              ctx.stroke();
              ctx.globalAlpha = 1;
            }

            for (const u of radar.units) {
              ctx.fillStyle = u.team === 'red' ? '#ff6b6b' : '#60a5fa';
              ctx.fillRect(toX(u.x) - 1, toY(u.z) - 1, u.heavy ? 2.6 : 1.7, u.heavy ? 2.6 : 1.7);
            }

            // Hottest firefight marker (subtle amber bracket)
            const hx = toX(radar.hotX);
            const hy = toY(radar.hotZ);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.8)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(hx, hy, 7, 0, Math.PI * 2);
            ctx.stroke();

            const cx = toX(radar.camX);
            const cy = toY(radar.camZ);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.1;
            ctx.strokeRect(cx - 5, cy - 3.5, 10, 7);
          },
          onDirectorLabel: (label) => setDirectorLabel(label),
          onWebglLost: () => setRenderMode('2d'),
          getViewerCount: () => adapter.getViewerCount(),
        });
        engineRef.current = ng;
        engine3dRef.current = null;
        nextGenRef.current = ng;
        setNextGenCamPreset('director');
        ng.start();
        setPaused(false);
        return () => {
          ng.destroy();
          engineRef.current = null;
          nextGenRef.current = null;
        };
      } catch (err) {
        console.error('[NextGenEngine] Init failed:', err);
        setRenderMode('2d');
        return;
      }
    }

    if (renderMode === '3d') {
      const mount = mount3dRef.current;
      if (!mount) return;
      try {
        const engine3d = new MilitaryBattleEngine3D(mount, currentSettings, currentStats, audio, {
          onHudUpdate: (snapshot) => setHud(snapshot),
          onStatsChange: (stats) => saveStats(stats),
          onMapAutoChange: (mapId) => {
            setSettings((prev) => {
              const next = { ...prev, mapId };
              saveSettings(next);
              return next;
            });
          },
          onDirectorLabel: (label) => setDirectorLabel(label),
          onRadarUpdate: (radar: RadarSnapshot) => {
            const rc = radarCanvasRef.current;
            if (!rc) return;
            const ctx = rc.getContext('2d');
            if (!ctx) return;
            const w = rc.width;
            const h = rc.height;
            const toX = (wx: number) => ((wx + WORLD_3D_W * 0.5) / WORLD_3D_W) * w;
            const toY = (wz: number) => ((wz + WORLD_3D_D * 0.5) / WORLD_3D_D) * h;

            ctx.fillStyle = radar.mapId === 'desert' ? '#261f14' : radar.mapId === 'winter' ? '#16202a' : radar.mapId === 'urban' ? '#171b1e' : '#111a14';
            ctx.fillRect(0, 0, w, h);

            // Winding river
            if (mapHasRiver(radar.mapId)) {
              ctx.strokeStyle = radar.mapId === 'winter' ? '#4d7796' : '#1d5678';
              ctx.lineWidth = 6;
              ctx.beginPath();
              for (let z = -WORLD_3D_D * 0.5; z <= WORLD_3D_D * 0.5; z += 40) {
                const px = toX(riverCenterAtZ(z, radar.mapId));
                const py = toY(z);
                if (z === -WORLD_3D_D * 0.5) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.stroke();
            }

            // 3 Grand East-West highways spanning the 2400m theater
            ctx.strokeStyle = '#3b4248';
            ctx.lineWidth = 2;
            for (const bz of BRIDGE_Z) {
              const py = toY(bz);
              ctx.beginPath();
              ctx.moveTo(toX(-760), py);
              ctx.lineTo(toX(760), py);
              ctx.stroke();
            }

            // 12 Separated Military Complexes + Massive Rear Army Staging Yards
            const drawBase = (bx: number, bz: number, col: string, rw: number, rh: number) => {
              ctx.fillStyle = col;
              ctx.fillRect(toX(bx) - rw / 2, toY(bz) - rh / 2, rw, rh);
            };
            for (const [b, col] of [[RED_BASES, '#dc2626'], [BLUE_BASES, '#2563eb']] as const) {
              drawBase(b.stagingYard.x, b.stagingYard.z, col === '#dc2626' ? 'rgba(220,38,38,0.28)' : 'rgba(37,99,235,0.28)', 24, 34);
              drawBase(b.citadel.x, b.citadel.z, col, 8, 9);
              drawBase(b.barracks.x, b.barracks.z, col, 5, 4);
              drawBase(b.armorDepot.x, b.armorDepot.z, col, 5, 5);
              drawBase(b.fireBase.x, b.fireBase.z, col, 5, 4);
              drawBase(b.airbase.x, b.airbase.z - 14, col, 16, 3);
            }

            // Live unit dots
            for (const u of radar.units) {
              ctx.fillStyle = u.team === 'red' ? '#ff6b6b' : '#60a5fa';
              const ux = toX(u.x);
              const uy = toY(u.z);
              if (u.air) {
                ctx.fillRect(ux - 2.2, uy - 2.2, 4.4, 4.4);
              } else {
                const sz = u.heavy ? 3.2 : 2.1;
                ctx.fillRect(ux - sz / 2, uy - sz / 2, sz, sz);
              }
            }

            // Hottest firefight marker (subtle amber bracket)
            const hx = toX(radar.hotX);
            const hy = toY(radar.hotZ);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(hx, hy, 7, 0, Math.PI * 2);
            ctx.stroke();

            // Active camera target crosshair
            const cx = toX(radar.camX);
            const cy = toY(radar.camZ);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(cx - 5, cy - 3.5, 10, 7);
          },
          onWebglLost: () => {
            setRenderMode('2d');
          },
          getViewerCount: () => adapter.getViewerCount(),
        });
        engineRef.current = engine3d;
        engine3dRef.current = engine3d;
        engine3d.start();
        setPaused(false);

        return () => {
          engine3d.destroy();
          engineRef.current = null;
          engine3dRef.current = null;
        };
      } catch {
        setRenderMode('2d');
        return;
      }
    } else {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const engine2d = new MilitaryBattleEngine(canvas, currentSettings, currentStats, audio, {
        onHudUpdate: (snapshot) => setHud(snapshot),
        onStatsChange: (stats) => saveStats(stats),
        onMapAutoChange: (mapId) => {
          setSettings((prev) => {
            const next = { ...prev, mapId };
            saveSettings(next);
            return next;
          });
        },
        getViewerCount: () => adapter.getViewerCount(),
      });
      engineRef.current = engine2d;
      engine3dRef.current = null;
      engine2d.start();
      setPaused(false);

      return () => {
        engine2d.destroy();
        engineRef.current = null;
      };
    }
  }, [renderMode]);

  // Realistic Live Stream Simulator loop (sends real TikFinity-format events through the adapter!)
  useEffect(() => {
    if (!simActive) return;
    const timer = window.setInterval(() => {
      const adapter = adapterRef.current;
      if (!adapter) return;
      const sender = SIM_NAMES[Math.floor(Math.random() * SIM_NAMES.length)];
      const roll = Math.random();

      if (roll < 0.22) {
        // Chat joining Red/Blue
        const choice = Math.random() < 0.5 ? '1' : '2';
        adapter.ingestRawJson(
          JSON.stringify({ event: 'chat', data: { nickname: sender, comment: choice } })
        );
      } else if (roll < 0.44) {
        // Viewer tapping likes
        adapter.ingestRawJson(
          JSON.stringify({
            event: 'like',
            data: { nickname: sender, likeCount: 20 + Math.floor(Math.random() * 25) },
          })
        );
      } else {
        // Random tiered gift
        const giftPool = [
          { name: 'Rose', coins: 1 },
          { name: 'Ice Cream', coins: 3 },
          { name: 'Doughnut', coins: 10 },
          { name: 'Perfume', coins: 30 },
          { name: 'Crown', coins: 50 },
          { name: 'Bouquet', coins: 85 },
          { name: 'Galaxy', coins: 120 },
          { name: 'Lion', coins: 350 },
        ];
        const weightedIdx =
          roll > 0.94 ? 7 : roll > 0.87 ? 6 : roll > 0.8 ? 5 : roll > 0.72 ? 4 : roll > 0.62 ? 3 : Math.floor(Math.random() * 3);
        const gift = giftPool[weightedIdx];
        adapter.ingestRawJson(
          JSON.stringify({
            event: 'gift',
            data: {
              nickname: sender,
              giftName: gift.name,
              diamondCount: gift.coins,
              repeatCount: 1,
              repeatEnd: true,
            },
          })
        );
      }
    }, 1100);
    return () => window.clearInterval(timer);
  }, [simActive]);

  // Keyboard shortcuts: H toggles Streamer Clean Mode, Space pauses/resumes, N toggles Night Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H' || e.key === 'ا') {
        setStreamerMode((v) => !v);
      } else if (e.key === 'n' || e.key === 'N') {
        setSettings((prev) => {
          const next = {
            ...prev,
            lightingMode: (prev.lightingMode === 'day' ? 'night' : 'day') as 'day' | 'night',
          };
          saveSettings(next);
          engineRef.current?.updateSettings(next);
          return next;
        });
      } else if (e.key === ' ' && !settingsOpen) {
        e.preventDefault();
        setPaused((prev) => {
          const next = !prev;
          engineRef.current?.setPaused(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen]);

  const handleUpdateSettings = (next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
    engineRef.current?.updateSettings(next);
    adapterRef.current?.updateSettings(next);
  };

  const handleSelectMap = (mapId: MapId) => {
    handleUpdateSettings({ ...settings, mapId });
  };

  const handleToggleNight = () => {
    handleUpdateSettings({
      ...settings,
      lightingMode: settings.lightingMode === 'day' ? 'night' : 'day',
    });
  };

  const handleToggleMute = () => {
    audioRef.current?.unlock();
    handleUpdateSettings({ ...settings, muted: !settings.muted });
  };

  const handleToggleLayout = () => {
    handleUpdateSettings({
      ...settings,
      layoutMode: settings.layoutMode === '9:16' ? '16:9' : '9:16',
    });
  };

  const handleSpawn = (team: Team, unit: UnitType, sender: string, count = 1) => {
    audioRef.current?.unlock();
    engineRef.current?.enqueueSpawn({ team, unit, count, sender, source: 'manual' });
  };

  const handleStressWave = (team: Team) => {
    audioRef.current?.unlock();
    engineRef.current?.triggerStressWave(team);
  };

  const handleTogglePause = () => {
    const next = !paused;
    setPaused(next);
    engineRef.current?.setPaused(next);
  };

  const handleStartPrep = (mins: 1 | 2 | 3) => {
    audioRef.current?.unlock();
    setPrepMinutes(mins);
    const nextSettings = { ...settings, prepSeconds: mins * 60 };
    handleUpdateSettings(nextSettings);
    engineRef.current?.startPrep(mins * 60);
  };

  const handleStartBattleNow = () => {
    audioRef.current?.unlock();
    setPaused(false);
    engineRef.current?.setPaused(false);
    engineRef.current?.startBattleNow();
  };

  const handleRestartRound = () => {
    setPaused(false);
    engineRef.current?.setPaused(false);
    engineRef.current?.restartRound();
  };

  const handleResetWins = () => {
    engineRef.current?.resetMatchCounters();
  };

  const redPct = Math.max(0, Math.min(100, (hud.redBaseHp / hud.redBaseMaxHp) * 100));
  const bluePct = Math.max(0, Math.min(100, (hud.blueBaseHp / hud.blueBaseMaxHp) * 100));
  const isVerticalFrame = settings.layoutMode === '9:16';
  const isNight = settings.lightingMode === 'night';

  const connectionLabel =
    connectionStatus === 'connected'
      ? 'TikTok متصل'
      : connectionStatus === 'connecting'
      ? 'جاري الاتصال'
      : connectionStatus === 'error'
      ? 'تعذر الربط'
      : simActive
      ? 'محاكاة لايف نشطة'
      : 'وضع الاختبار';

  return (
    <div
      className="min-h-screen bg-[#0c1013] text-[#e6edf2]"
      onPointerDown={() => audioRef.current?.unlock()}
    >
      {/* Clean Single-Row Top Bar (Hidden in Streamer Mode) */}
      {!streamerMode && (
        <header className="border-b border-[#1c242b] bg-[#101518]/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3">
            <h1 className="whitespace-nowrap shrink-0 text-lg font-extrabold tracking-tight text-white">
              خط النار
            </h1>

            <div className="hidden items-center gap-3 text-xs text-slate-400 md:flex">
              <span
                className={
                  connectionStatus === 'connected'
                    ? 'font-semibold text-emerald-400'
                    : simActive
                    ? 'font-semibold text-amber-300'
                    : connectionStatus === 'error'
                    ? 'font-semibold text-red-400'
                    : 'text-slate-300'
                }
              >
                {connectionLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>{MAP_CATALOG[hud.mapId].labelAr}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">الجولة {hud.roundNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">المشاركون {hud.activeViewerCount}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center overflow-hidden rounded-lg border border-[#263139] bg-[#161e23]">
                {([
                  ['nextgen', 'ECS'],
                  ['3d', '3D'],
                  ['2d', '2D'],
                ] as const).map(([mId, mLabel]) => (
                  <button
                    key={mId}
                    type="button"
                    onClick={() => setRenderMode(mId)}
                    className={`flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      renderMode === mId
                        ? mId === 'nextgen'
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-emerald-500/20 text-emerald-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                    title={
                      mId === 'nextgen'
                        ? 'المعمارية الجديدة: محاكاة SoA مفصولة + GPU Instancing + LOD + GLB/PBR'
                        : mId === '3d'
                        ? 'العرض ثلاثي الأبعاد القديم (Legacy)'
                        : 'العرض ثنائي الأبعاد 2D'
                    }
                  >
                    {mId === 'nextgen' && <Box className="h-3.5 w-3.5" />}
                    <span>{mLabel}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleToggleNight}
                className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  isNight
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'border-[#263139] bg-[#161e23] text-slate-200 hover:bg-[#1f2930]'
                }`}
                title="تبديل نهار / ليل (N)"
              >
                {isNight ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{isNight ? 'ليلي' : 'نهاري'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleLayout}
                className="flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#263139] bg-[#161e23] px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#1f2930]"
                title="تبديل أبعاد الشاشة"
              >
                {isVerticalFrame ? (
                  <>
                    <Monitor className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">16:9</span>
                  </>
                ) : (
                  <>
                    <Smartphone className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">9:16</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#263139] bg-[#161e23] text-slate-200 transition-colors hover:bg-[#1f2930]"
                aria-label={settings.muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              >
                {settings.muted ? (
                  <VolumeX className="h-4 w-4 text-red-400" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setStreamerMode(true)}
                className="flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#263139] bg-[#161e23] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#1f2930]"
                title="اختصار H"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">وضع البث</span>
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-[#2563eb] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
              >
                <Settings className="h-3.5 w-3.5" />
                الإعدادات والربط
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Floating Streamer Mode Exit */}
      {streamerMode && (
        <button
          type="button"
          onClick={() => setStreamerMode(false)}
          className="fixed top-3 left-3 z-40 flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0c1013]/85 px-3 py-1.5 text-xs font-semibold text-white/85 opacity-40 transition-opacity hover:opacity-100"
          title="اضغط H لإظهار التحكم"
        >
          <Eye className="h-3.5 w-3.5" />
          إظهار التحكم (H)
        </button>
      )}

      {/* Main Battle Stage */}
      <main
        className={`flex flex-col items-center gap-4 px-3 py-4 sm:px-4 ${
          streamerMode ? 'min-h-screen justify-center py-0' : ''
        }`}
      >
        <div
          className={`w-full overflow-hidden rounded-xl border border-[#232d35] bg-[#11161a] shadow-2xl ${
            isVerticalFrame
              ? 'mx-auto flex max-w-[460px] flex-col'
              : 'mx-auto max-w-[1440px]'
          }`}
        >
          {/* Scoreboard Header Strip */}
          <div
            dir="ltr"
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 border-b border-[#202930] bg-[#12181c] px-3 py-2.5 sm:px-4"
          >
            {/* Red Side */}
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-red-500/40 bg-[#14181c]">
                <img
                  src={MAP_ASSETS.redEmblem}
                  alt={settings.redTeamName}
                  className="h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-red-400">
                    {settings.redTeamName}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-white tabular-nums">
                    {hud.redBaseHp}
                  </span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-[#222a30]">
                  <div
                    className={`h-full transition-all duration-150 ${
                      hud.desperateTeam === 'red' ? 'bg-amber-500' : 'bg-[#dc2626]'
                    }`}
                    style={{ width: `${redPct}%` }}
                  />
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                  <span>
                    {hud.redTotalUnits.toLocaleString('en-US')} جندي
                    {hud.redReserveCount > 0 && (
                      <span className="text-slate-500"> (احتياط {hud.redReserveCount.toLocaleString('en-US')})</span>
                    )}
                  </span>
                  {hud.redMvp && (
                    <span className="truncate text-amber-300">MVP: {hud.redMvp.name}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Center Wins & Clock */}
            <div className="flex flex-col items-center px-2">
              <div className="flex items-center gap-2 font-mono text-base font-bold tabular-nums sm:text-lg">
                <span className="text-red-400">{hud.redWins}</span>
                <span className="text-slate-600">:</span>
                <span className="text-blue-400">{hud.blueWins}</span>
              </div>
              <div className={`font-mono text-[10px] tabular-nums ${hud.phase === 'PREP_STAGING' ? 'font-bold text-amber-300' : 'text-slate-400'}`}>
                {hud.phase === 'LOBBY'
                  ? 'تهيئة الجيش'
                  : hud.phase === 'PREP_STAGING'
                  ? `تجميع ${formatClock(hud.prepCountdown)}`
                  : formatClock(hud.roundSeconds)}
              </div>
            </div>

            {/* Blue Side */}
            <div className="flex min-w-0 flex-row-reverse items-center gap-2.5 text-right">
              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-blue-500/40 bg-[#14181c]">
                <img
                  src={MAP_ASSETS.blueEmblem}
                  alt={settings.blueTeamName}
                  className="h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-row-reverse items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-blue-400">
                    {settings.blueTeamName}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-white tabular-nums">
                    {hud.blueBaseHp}
                  </span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-[#222a30]">
                  <div
                    className={`ml-auto h-full transition-all duration-150 ${
                      hud.desperateTeam === 'blue' ? 'bg-amber-500' : 'bg-[#2563eb]'
                    }`}
                    style={{ width: `${bluePct}%` }}
                  />
                </div>
                <div className="mt-0.5 flex flex-row-reverse items-center justify-between text-[10px] text-slate-400 tabular-nums">
                  <span>
                    {hud.blueTotalUnits.toLocaleString('en-US')} جندي
                    {hud.blueReserveCount > 0 && (
                      <span className="text-slate-500"> (احتياط {hud.blueReserveCount.toLocaleString('en-US')})</span>
                    )}
                  </span>
                  {hud.blueMvp && (
                    <span className="truncate text-amber-300">MVP: {hud.blueMvp.name}</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 16:9 Grand Battlefield Viewport (NextGen ECS, Legacy 3D, or 2D Canvas) */}
          <div className="relative aspect-[16/9] w-full bg-[#151b1f]">
            {renderMode === '3d' || renderMode === 'nextgen' ? (
              <div ref={mount3dRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
            ) : (
              <canvas ref={canvasRef} className="block h-full w-full" />
            )}

            {/* Static Smart Director Camera Badge for BOTH NextGen and Legacy 3D (No backdrop-blur, no pulsing dots!) */}
            {((renderMode === 'nextgen' && directorLabel) ||
              (renderMode === '3d' && cameraPreset === 'director' && directorLabel)) &&
              hud.phase !== 'VICTORY_COUNTDOWN' && (
                <button
                  type="button"
                  onClick={() => {
                    if (renderMode === 'nextgen') {
                      setNextGenCamPreset('director');
                      nextGenRef.current?.setCameraPreset('director');
                    } else {
                      setCameraPreset('director');
                      engine3dRef.current?.setCameraPreset('director');
                    }
                  }}
                  title="اضغط للعودة الفورية إلى المخرج الذكي"
                  className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-[#0c1013]/88 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition-colors hover:border-amber-400/70"
                >
                  <Camera className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{directorLabel}</span>
                </button>
              )}

            {/* Compact Interactive Tactical Mini-Map Radar (zero React re-renders, click to jump camera!) */}
            {(renderMode === '3d' || renderMode === 'nextgen') && !streamerMode && hud.phase !== 'VICTORY_COUNTDOWN' && (
              <div className="absolute bottom-2.5 left-2.5 z-10 overflow-hidden rounded-md border border-[#2f3b44] bg-[#0b0f12]/90 shadow-lg">
                <canvas
                  ref={radarCanvasRef}
                  width={176}
                  height={101}
                  title="اضغط على الرادار لنقل الكاميرا فوراً"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const nx = (e.clientX - rect.left) / rect.width;
                    const ny = (e.clientY - rect.top) / rect.height;
                    if (renderMode === 'nextgen') {
                      const wx = (nx - 0.5) * THEATER_W;
                      const wz = (ny - 0.5) * THEATER_D;
                      nextGenRef.current?.panCameraToWorld(wx, wz);
                    } else {
                      const wx = (nx - 0.5) * WORLD_3D_W;
                      const wz = (ny - 0.5) * WORLD_3D_D;
                      engine3dRef.current?.panCameraToWorld(wx, wz);
                    }
                  }}
                  className="block cursor-crosshair"
                />
                <div className="flex items-center justify-between border-t border-[#1f2930] px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
                  <span className="text-red-400">أحمر</span>
                  <span>{renderMode === 'nextgen' ? 'رادار 4×2.4 كم' : 'رادار الجبهة (اضغط للتنقل)'}</span>
                  <span className="text-blue-400">أزرق</span>
                </div>
              </div>
            )}

            {/* Cinematic Mega-Gift Alert Banner */}
            {hud.megaAlert && hud.phase !== 'VICTORY_COUNTDOWN' && (
              <div
                className={`pointer-events-none absolute top-3 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2.5 rounded-lg border px-4 py-1.5 shadow-xl ${
                  hud.megaAlert.team === 'red'
                    ? 'border-red-500/70 bg-[#121619]/92 text-red-100'
                    : 'border-blue-500/70 bg-[#121619]/92 text-blue-100'
                }`}
              >
                <ContributorAvatar
                  entry={{
                    name: hud.megaAlert.sender,
                    score: 0,
                    avatarUrl: hud.megaAlert.avatarUrl,
                  }}
                  team={hud.megaAlert.team}
                />
                <div className="text-xs font-extrabold sm:text-sm">
                  {hud.megaAlert.sender} أطلق{' '}
                  <span className="text-amber-300">{hud.megaAlert.unitLabel}</span>
                </div>
              </div>
            )}

            {/* Non-Blocking LOBBY / PREP_STAGING Command Bar (No backdrop-blur, watch both camps!) */}
            {(hud.phase === 'LOBBY' || hud.phase === 'PREP_STAGING') && !hud.megaAlert && (
              <div className="absolute top-3 left-1/2 z-20 flex flex-wrap items-center justify-center gap-2 -translate-x-1/2 rounded-lg border border-amber-500/45 bg-[#0c1013]/92 px-3.5 py-2 shadow-2xl">
                {hud.phase === 'LOBBY' ? (
                  <>
                    <span className="text-xs font-bold text-amber-200">تهيئة الجيش:</span>
                    <div className="flex items-center gap-1 rounded-md bg-[#141a1f] p-0.5">
                      {([1, 2, 3] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setPrepMinutes(m)}
                          className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                            prepMinutes === m
                              ? 'bg-amber-500/25 text-amber-200'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {m} دق
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleStartPrep(prepMinutes)}
                      className="rounded-md bg-amber-600 px-3 py-1 text-xs font-extrabold text-white transition-colors hover:bg-amber-500"
                    >
                      ابدأ التجميع
                    </button>
                    <button
                      type="button"
                      onClick={handleStartBattleNow}
                      className="rounded-md border border-emerald-500/50 bg-emerald-600/20 px-3 py-1 text-xs font-bold text-emerald-200 transition-colors hover:bg-emerald-600/35"
                    >
                      ابدأ المعركة الآن
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-xs font-bold text-amber-200">مؤقت تجميع الجيوش:</span>
                    <span className="rounded bg-[#1a2228] px-2.5 py-0.5 font-mono text-sm font-extrabold text-white tabular-nums">
                      {formatClock(hud.prepCountdown)}
                    </span>
                    <span className="hidden text-[11px] text-slate-300 sm:inline">
                      التكبيسات والهدايا تبني الاحتياط الآن
                    </span>
                    <button
                      type="button"
                      onClick={handleStartBattleNow}
                      className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white transition-colors hover:bg-emerald-500"
                    >
                      انطلق للمعركة الآن
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Desperate Defense Warning */}
            {hud.phase === 'DESPERATE_DEFENSE' && hud.desperateTeam && !hud.megaAlert && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-amber-500/60 bg-[#121619]/90 px-3 py-1 text-xs font-bold text-amber-300">
                إنذار طوارئ! مدفعية{' '}
                {hud.desperateTeam === 'red' ? settings.redTeamName : settings.blueTeamName} مفعّلة
              </div>
            )}

            {/* Live Battle Feed Toasts */}
            {hud.feed.length > 0 && hud.phase !== 'VICTORY_COUNTDOWN' && (
              <div className="pointer-events-none absolute right-2.5 bottom-2.5 flex max-w-[65%] flex-col items-end gap-1">
                {hud.feed.slice(0, isVerticalFrame ? 2 : 3).map((item, idx) => (
                  <div
                    key={item.id}
                    className={`rounded border px-2.5 py-0.5 text-[11px] font-semibold transition-opacity ${
                      item.team === 'red'
                        ? 'border-red-500/35 bg-[#0e1215]/88 text-red-200'
                        : 'border-blue-500/35 bg-[#0e1215]/88 text-blue-200'
                    }`}
                    style={{ opacity: idx === 0 ? 0.95 : idx === 1 ? 0.72 : 0.48 }}
                  >
                    {item.text}
                  </div>
                ))}
              </div>
            )}

            {/* Victory Banner */}
            {hud.phase === 'VICTORY_COUNTDOWN' && hud.winner && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0c1013]/82 p-4 text-center">
                <Trophy
                  className={`mb-2 h-11 w-11 ${
                    hud.winner === 'red' ? 'text-red-400' : 'text-blue-400'
                  }`}
                />
                <div className="text-xs font-semibold text-slate-300">
                  نهاية الجولة {hud.roundNumber}
                </div>
                <h2
                  className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
                    hud.winner === 'red' ? 'text-red-400' : 'text-blue-400'
                  }`}
                >
                  انتصار {hud.winner === 'red' ? settings.redTeamName : settings.blueTeamName}
                </h2>
                <div className="mt-2 font-mono text-lg font-bold text-white tabular-nums">
                  {hud.redWins} : {hud.blueWins}
                </div>
                <div className="mt-3 text-xs text-amber-300 tabular-nums">
                  الجولة القادمة خلال {hud.restartCountdown} ثوانٍ
                </div>
              </div>
            )}

            {/* Paused Overlay */}
            {paused && hud.phase !== 'VICTORY_COUNTDOWN' && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0c1013]/65">
                <div className="rounded-lg border border-white/20 bg-[#121619]/92 px-5 py-2 text-sm font-bold text-white">
                  المعركة متوقفة مؤقتاً
                </div>
              </div>
            )}
          </div>

          {/* 3D / NextGen Quick Camera Preset Strip */}
          {(renderMode === '3d' || renderMode === 'nextgen') && !streamerMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2930] bg-[#101518] px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex items-center gap-1 pl-1 text-[11px] font-bold text-slate-400">
                  <Camera className="h-3.5 w-3.5" />
                  الكاميرا:
                </span>
                {renderMode === 'nextgen'
                  ? NEXTGEN_QUICK_CAMERAS.map((btn) => (
                      <button
                        key={btn.id}
                        type="button"
                        onClick={() => {
                          setNextGenCamPreset(btn.id);
                          nextGenRef.current?.setCameraPreset(btn.id);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          nextGenCamPreset === btn.id
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                            : 'border-[#263139] bg-[#161e23] text-slate-300 hover:bg-[#1f2930]'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))
                  : CAMERA_PRESET_BUTTONS.map((btn) => (
                      <button
                        key={btn.id}
                        type="button"
                        onClick={() => {
                          setCameraPreset(btn.id);
                          engine3dRef.current?.setCameraPreset(btn.id);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          cameraPreset === btn.id
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                            : 'border-[#263139] bg-[#161e23] text-slate-300 hover:bg-[#1f2930]'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
              </div>
              <div className="hidden text-[10px] text-slate-400 xl:block">
                {renderMode === 'nextgen'
                  ? 'اسحب للتدوير • زر يمين للتحريك • عجلة الماوس للتقريب • اضغط الرادار للانتقال السريع'
                  : 'اسحب للتدوير • زر يمين للتحريك • عجلة الماوس للتقريب • اضغط الثكنات / مستودع المدرّعات / بطارية المدفعية / مهابِط H'}
              </div>
            </div>
          )}

          {/* Top 3 Contributors Leaderboard Strip */}
          {(hud.topRed.length > 0 || hud.topBlue.length > 0) && (
            <div className="grid grid-cols-1 divide-y divide-[#1f2930] border-t border-[#1f2930] bg-[#101518] text-[11px] sm:grid-cols-2 sm:divide-x sm:divide-y-0 sm:divide-x-reverse">
              <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="font-bold text-red-400">أقوى الداعمين:</span>
                {hud.topRed.length === 0 ? (
                  <span className="text-slate-500">بانتظار أول داعم</span>
                ) : (
                  hud.topRed.map((entry, idx) => (
                    <div key={`r-${entry.name}`} className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-amber-300">#{idx + 1}</span>
                      <ContributorAvatar entry={entry} team="red" />
                      <span className="max-w-[82px] truncate font-semibold text-slate-100">
                        {entry.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {entry.score}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="font-bold text-blue-400">أقوى الداعمين:</span>
                {hud.topBlue.length === 0 ? (
                  <span className="text-slate-500">بانتظار أول داعم</span>
                ) : (
                  hud.topBlue.map((entry, idx) => (
                    <div key={`b-${entry.name}`} className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-amber-300">#{idx + 1}</span>
                      <ContributorAvatar entry={entry} team="blue" />
                      <span className="max-w-[82px] truncate font-semibold text-slate-100">
                        {entry.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {entry.score}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 9:16 Streamer Companion Area */}
          {isVerticalFrame && (
            <div className="flex flex-col border-t border-[#202930] bg-[#11171b]">
              <div className="grid grid-cols-2 divide-x divide-x-reverse divide-[#202930] border-b border-[#1d262c] text-center">
                <div className="px-3 py-2.5">
                  <div className="text-xs font-extrabold text-red-400">{settings.redTeamName}</div>
                  <div className="mt-0.5 text-[11px] text-slate-300">
                    اكتب <span className="font-mono font-bold text-white">1</span> أو{' '}
                    <span className="font-semibold text-white">أحمر</span>
                  </div>
                </div>
                <div className="px-3 py-2.5">
                  <div className="text-xs font-extrabold text-blue-400">{settings.blueTeamName}</div>
                  <div className="mt-0.5 text-[11px] text-slate-300">
                    اكتب <span className="font-mono font-bold text-white">2</span> أو{' '}
                    <span className="font-semibold text-white">أزرق</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1 border-b border-[#1d262c] px-2.5 py-2 text-center text-[10px]">
                {(['infantry', 'rpg', 'apc', 'tank', 'sam', 'artillery', 'heli', 'jet'] as UnitType[]).map(
                  (uType) => {
                    const rule = settings.giftRules.find((r) => r.unit === uType);
                    const isJet = uType === 'jet';
                    const shortLabel =
                      uType === 'infantry'
                        ? 'مشاة'
                        : uType === 'rpg'
                        ? 'RPG'
                        : uType === 'apc'
                        ? 'مدرّعة'
                        : uType === 'tank'
                        ? 'دبابة'
                        : uType === 'sam'
                        ? 'دفاع جوي'
                        : uType === 'artillery'
                        ? 'راجمة'
                        : uType === 'heli'
                        ? 'مروحية'
                        : 'غارة';
                    return (
                      <div key={uType} className="rounded bg-[#172026] px-1 py-1">
                        <div className={`font-bold ${isJet ? 'text-amber-300' : 'text-white'}`}>
                          {shortLabel}
                        </div>
                        <div
                          className={`tabular-nums ${
                            isJet ? 'text-amber-300/80' : 'text-slate-400'
                          }`}
                        >
                          {rule?.minCoins ?? 1}+ عملة
                        </div>
                      </div>
                    );
                  }
                )}
              </div>

              <div className="flex min-h-[140px] flex-col items-center justify-center px-4 py-5 text-center">
                {!streamerMode && (
                  <>
                    <div className="text-xs font-semibold text-slate-500">
                      منطقة الأمان لتعليقات وهدايا TikTok
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      تُترك فارغة أثناء البث المباشر حتى لا تغطي التعليقات ساحة القتال
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Manual Test & Control Deck */}
        {!streamerMode && (
          <ControlDeck
            redTeamName={settings.redTeamName}
            blueTeamName={settings.blueTeamName}
            paused={paused}
            simActive={simActive}
            currentMapId={hud.mapId}
            onSelectMap={handleSelectMap}
            onToggleSim={() => {
              audioRef.current?.unlock();
              setSimActive((v) => !v);
            }}
            onTogglePause={handleTogglePause}
            onRestartRound={handleRestartRound}
            onResetWins={handleResetWins}
            onSpawn={handleSpawn}
            onStressWave={handleStressWave}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChangeSettings={handleUpdateSettings}
        connectionStatus={connectionStatus}
        connectionDetail={connectionDetail}
        bridgeLogs={bridgeLogs}
        onConnect={(url) => adapterRef.current?.connect(url)}
        onDisconnect={() => adapterRef.current?.disconnect()}
        onTestJson={(raw) =>
          adapterRef.current?.ingestRawJson(raw) ?? { ok: false, summary: 'المحوّل غير جاهز' }
        }
        onResetWins={handleResetWins}
      />
      {renderMode === 'nextgen' && !streamerMode && (
        <NextGenHudOverlay
          simTelemetry={simTelemetry}
          renderTelemetry={renderTelemetry}
          assetManifest={assetManifest}
          buildingManifest={buildingManifest}
          benchActive={benchActive}
          benchProgress={benchProgress}
          benchReport={benchReport}
          redDoctrine={redDoctrine}
          blueDoctrine={blueDoctrine}
          onChangeDoctrine={(team, doc) => {
            if (team === 'red') setRedDoctrine(doc);
            else setBlueDoctrine(doc);
            nextGenRef.current?.setDoctrine(team, doc);
          }}
          onRunBenchmark={(units) => nextGenRef.current?.runBenchmark(units)}
          onSelectCamera={(preset) => {
            setNextGenCamPreset(preset);
            nextGenRef.current?.setCameraPreset(preset);
          }}
          onUploadGlb={(slot, file) => {
            void (async () => {
              const packed = await importLocalModelFile(file);
              const id = `upload-${Date.now()}`;
              const cleanName = file.name.replace(/\.(glb|gltf|zip)$/i, '');
              const localAsset = {
                id,
                name: cleanName,
                source: 'upload' as const,
                sourceUrl: '',
                author: 'استيراد محلي',
                licenseLabel: 'ملف محلي',
                licenseSlug: 'user-local',
                commercialAllowed: true,
                attributionRequired: false,
                attributionText: 'ملف مستورد محلياً بواسطة المستخدم',
                thumbnailUrl: '',
                glbBuffer: packed.glbBuffer,
                byteSize: packed.byteSize,
                triangles: packed.triangles,
                hasPbrMaps: packed.hasPbrMaps,
                assignedUnitType: slot,
                savedAt: Date.now(),
              };
              await saveAssetToLibrary(localAsset, slot);
              void saveSlotToProjectFiles(slot, localAsset);
              await nextGenRef.current?.loadAssetBuffer(slot, packed.glbBuffer, {
                fileName: file.name,
                assetId: id,
                source: 'استيراد محلي',
                licenseLabel: 'ملف محلي',
              });
            })();
          }}
          onOpenDiscovery={(slot, cat) => {
            if (slot) setDiscoveryUnit(slot);
            setDiscoveryCategory(cat);
            setDiscoveryOpen(true);
          }}
          onClearAsset={(slot) => {
            void nextGenRef.current?.clearCustomAsset(slot);
          }}
          onRotateUnit={(unit) => {
            nextGenRef.current?.rotateUnit90(unit);
          }}
        />
      )}
      <AssetDiscoveryModal
        open={discoveryOpen}
        initialUnitType={discoveryUnit}
        initialCategory={discoveryCategory}
        onClose={() => setDiscoveryOpen(false)}
        onAssetApplied={async (slot, glbBuffer, meta) => {
          await nextGenRef.current?.loadAssetBuffer(slot, glbBuffer, meta);
        }}
      />
    </div>
  );
}
