import { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  fetchProjectManifest,
  saveSlotToProjectFiles,
  uploadSlotThumbnail,
} from './engine/assets/projectSync';
import { captureGlbThumbnailWebp } from './engine/assets/thumbnailGenerator';
import { NextGenMilitaryEngine } from './engine/NextGenEngine';
import type { NextGenCameraPreset } from './engine/rendering/instancedRenderer';
import type { BuildingSlotManifestEntry } from './engine/rendering/theaterEnvironment';
import {
  AIRBASE_X,
  AIRBASE_Z,
  ARTILLERY_LINE_X,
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
import { loadSettings, loadStats, saveSettings, saveStats } from './game/storage';
import {
  BASE_MAX_HP,
  ConnectionStatus,
  GameSettings,
  HudSnapshot,
  InitialArmyPreset,
  MAP_ASSETS,
  MAP_CATALOG,
  MapId,
  MvpEntry,
  Team,
  UnitType,
} from './game/types';

const INITIAL_ARMY_PRESETS: { id: InitialArmyPreset; label: string }[] = [
  { id: 'empty', label: 'فارغ 0' },
  { id: 'small', label: 'طليعة 18' },
  { id: 'medium', label: 'متوسط 56' },
];

const NEXTGEN_QUICK_CAMERAS: { id: NextGenCameraPreset; label: string }[] = [
  { id: 'director', label: 'المخرج الذكي' },
  { id: 'frontline', label: 'أعنف اشتباك' },
  { id: 'overview', label: 'نظرة شاملة' },
  { id: 'red_parade', label: 'اصطفاف الأحمر' },
  { id: 'blue_parade', label: 'اصطفاف الأزرق' },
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
  redKills: 0,
  blueKills: 0,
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
  const mount3dRef = useRef<HTMLDivElement | null>(null);
  const radarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<NextGenMilitaryEngine | null>(null);
  const audioRef = useRef<TacticalAudioMixer | null>(null);
  const adapterRef = useRef<TikTokBridgeAdapter | null>(null);

  const [webglLost, setWebglLost] = useState(false);
  const [simTelemetry, setSimTelemetry] = useState<SimTelemetry | null>(null);
  const [renderTelemetry, setRenderTelemetry] = useState<RenderTelemetry | null>(null);
  const [assetManifest, setAssetManifest] = useState<UnitAssetManifestEntry[]>([]);
  const [buildingManifest, setBuildingManifest] = useState<BuildingSlotManifestEntry[]>([]);
  const [baseThumbVersion] = useState<number>(() => Date.now());
  const [thumbVersions, setThumbVersions] = useState<Partial<Record<AssetSlotId, number>>>({});
  const [benchActive, setBenchActive] = useState(false);
  const [benchProgress, setBenchProgress] = useState(0);
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null);
  const [redDoctrine, setRedDoctrine] = useState<BattleDoctrine>('balanced');
  const [blueDoctrine, setBlueDoctrine] = useState<BattleDoctrine>('balanced');
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [discoveryUnit, setDiscoveryUnit] = useState<AssetSlotId>('infantry');
  const [discoveryCategory, setDiscoveryCategory] = useState<AssetCategoryFilter | undefined>(undefined);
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

  const bumpThumbVersion = useCallback((slot: AssetSlotId) => {
    setThumbVersions((prev) => ({ ...prev, [slot]: Date.now() }));
  }, []);

  // Auto-generate missing real 3D WebP thumbnails (e.g., SAM Patriot GLB uploaded without remote thumbnail)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const manifest = await fetchProjectManifest();
      if (!manifest?.slots || cancelled) return;
      for (const entry of Object.values(manifest.slots)) {
        if (cancelled || !entry?.localGlbPath) continue;
        let needsThumb = !entry.localThumbnailPath;
        if (!needsThumb && entry.localThumbnailPath) {
          try {
            const headRes = await fetch(`${entry.localThumbnailPath}?v=${entry.savedAt || Date.now()}`, {
              method: 'HEAD',
              cache: 'no-store',
            });
            const ct = headRes.headers.get('content-type') || '';
            if (!headRes.ok || !ct.startsWith('image/')) {
              needsThumb = true;
            }
          } catch {
            needsThumb = true;
          }
        }
        if (!needsThumb || cancelled) continue;
        try {
          const res = await fetch(`${entry.localGlbPath}?v=${entry.savedAt || Date.now()}`, {
            cache: 'no-store',
          });
          if (!res.ok || cancelled) continue;
          const buf = await res.arrayBuffer();
          const blob = await captureGlbThumbnailWebp(buf);
          if (blob && !cancelled) {
            const up = await uploadSlotThumbnail(entry.slot, blob);
            if (up.ok && !cancelled) {
              setThumbVersions((prev) => ({ ...prev, [entry.slot]: Date.now() }));
            }
          }
        } catch {
          // ignore
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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

  // Initialize Pure ECS NextGenMilitaryEngine
  useEffect(() => {
    const audio = audioRef.current;
    const adapter = adapterRef.current;
    const mount = mount3dRef.current;
    if (!audio || !adapter || !mount) return;

    const currentSettings = loadSettings();
    const currentStats = loadStats();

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

          ctx.fillStyle =
            radar.mapId === 'desert'
              ? '#261f14'
              : radar.mapId === 'winter'
              ? '#16202a'
              : radar.mapId === 'urban'
              ? '#171b1e'
              : '#111a14';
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

          // Rear HQ, Airbase, Artillery Line & Defense Lines (Army IN FRONT protecting Rear HQ)
          for (const [dir, col] of [
            [-1, '#dc2626'],
            [1, '#2563eb'],
          ] as const) {
            ctx.fillStyle = col;
            ctx.fillRect(toX(dir * HQ_X) - 5, toY(0) - 9, 10, 18);
            // Airbase runway marker
            ctx.globalAlpha = 0.7;
            ctx.fillRect(toX(dir * AIRBASE_X) - 5, toY(AIRBASE_Z) - 1.5, 10, 3);
            ctx.strokeStyle = col;
            ctx.lineWidth = 1;
            ctx.globalAlpha = 0.55;
            ctx.beginPath();
            ctx.moveTo(toX(dir * DEFENSE_LINE_1_X), toY(-980));
            ctx.lineTo(toX(dir * DEFENSE_LINE_1_X), toY(980));
            ctx.moveTo(toX(dir * DEFENSE_LINE_2_X), toY(-920));
            ctx.lineTo(toX(dir * DEFENSE_LINE_2_X), toY(920));
            ctx.stroke();
            ctx.setLineDash([2, 2]);
            ctx.globalAlpha = 0.35;
            ctx.beginPath();
            ctx.moveTo(toX(dir * ARTILLERY_LINE_X), toY(-880));
            ctx.lineTo(toX(dir * ARTILLERY_LINE_X), toY(880));
            ctx.stroke();
            ctx.setLineDash([]);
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
        onWebglLost: () => setWebglLost(true),
        getViewerCount: () => adapter.getViewerCount(),
      });
      engineRef.current = ng;
      setWebglLost(false);
      setNextGenCamPreset('director');
      ng.start();
      setPaused(false);
      return () => {
        ng.destroy();
        engineRef.current = null;
      };
    } catch (err) {
      console.error('[NextGenEngine] Init failed:', err);
      setWebglLost(true);
      return;
    }
  }, []);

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

  const handleUpdateSettings = useCallback((next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
    engineRef.current?.updateSettings(next);
    adapterRef.current?.updateSettings(next);
  }, []);

  const handleSelectMap = useCallback((mapId: MapId) => {
    setSettings((prev) => {
      const next = { ...prev, mapId };
      saveSettings(next);
      engineRef.current?.updateSettings(next);
      adapterRef.current?.updateSettings(next);
      return next;
    });
  }, []);

  const handleSelectArmyPreset = useCallback((preset: InitialArmyPreset) => {
    setSettings((prev) => {
      const next = { ...prev, initialArmyPreset: preset };
      saveSettings(next);
      adapterRef.current?.updateSettings(next);
      return next;
    });
    engineRef.current?.setInitialArmyPreset(preset);
  }, []);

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

  const handleSpawn = useCallback((team: Team, unit: UnitType, sender: string, count = 1) => {
    audioRef.current?.unlock();
    engineRef.current?.enqueueSpawn({ team, unit, count, sender, source: 'manual' });
  }, []);

  const handleStressWave = useCallback((team: Team) => {
    audioRef.current?.unlock();
    engineRef.current?.triggerStressWave(team);
  }, []);

  const handleToggleSim = useCallback(() => {
    audioRef.current?.unlock();
    setSimActive((v) => !v);
  }, []);

  const handleTogglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      engineRef.current?.setPaused(next);
      return next;
    });
  }, []);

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

  const handleRestartRound = useCallback(() => {
    setPaused(false);
    engineRef.current?.setPaused(false);
    engineRef.current?.restartRound();
  }, []);

  const handleResetWins = useCallback(() => {
    engineRef.current?.resetMatchCounters();
  }, []);

  const handleChangeDoctrine = useCallback((team: Team, doc: BattleDoctrine) => {
    if (team === 'red') setRedDoctrine(doc);
    else setBlueDoctrine(doc);
    engineRef.current?.setDoctrine(team, doc);
  }, []);

  const handleRunBenchmark = useCallback((units: number) => {
    engineRef.current?.runBenchmark(units);
  }, []);

  const handleSelectCamera = useCallback((preset: NextGenCameraPreset) => {
    setNextGenCamPreset(preset);
    engineRef.current?.setCameraPreset(preset);
  }, []);

  const handleOpenDiscovery = useCallback((slot?: AssetSlotId, cat?: AssetCategoryFilter) => {
    if (slot) setDiscoveryUnit(slot);
    setDiscoveryCategory(cat);
    setDiscoveryOpen(true);
  }, []);

  const handleClearAsset = useCallback((slot: AssetSlotId) => {
    void engineRef.current?.clearCustomAsset(slot);
    bumpThumbVersion(slot);
  }, [bumpThumbVersion]);

  const handleRotateUnit = useCallback((unit: UnitType) => {
    engineRef.current?.rotateUnit90(unit);
  }, []);

  const handleUploadGlb = useCallback((slot: AssetSlotId, file: File) => {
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
      await saveSlotToProjectFiles(slot, localAsset);
      const thumbBlob = await captureGlbThumbnailWebp(packed.glbBuffer);
      if (thumbBlob) {
        await uploadSlotThumbnail(slot, thumbBlob);
      }
      await engineRef.current?.loadAssetBuffer(slot, packed.glbBuffer, {
        fileName: file.name,
        assetId: id,
        source: 'استيراد محلي',
        licenseLabel: 'ملف محلي',
      });
      bumpThumbVersion(slot);
    })();
  }, [bumpThumbVersion]);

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
              <div
                className="flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-200"
                title="محرك ECS نقي: محاكاة SoA مفصولة + GPU Instancing + LOD + GLB/PBR"
              >
                <Box className="h-3.5 w-3.5" />
                <span>ECS</span>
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
                    <span className="text-red-300/90"> · تصفية {(hud.redKills ?? 0).toLocaleString('en-US')}</span>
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
                    <span className="text-blue-300/90"> · تصفية {(hud.blueKills ?? 0).toLocaleString('en-US')}</span>
                  </span>
                  {hud.blueMvp && (
                    <span className="truncate text-amber-300">MVP: {hud.blueMvp.name}</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 16:9 Grand Battlefield Viewport (Pure ECS + WebGL Instanced Renderer) */}
          <div className="relative aspect-[16/9] w-full bg-[#151b1f]">
            <div ref={mount3dRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

            {webglLost && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-[#0c1013]/92 p-6 text-center">
                <h2 className="text-lg font-extrabold text-amber-300">
                  تم فقدان سياق الرسوميات (WebGL)
                </h2>
                <p className="max-w-md text-xs text-slate-300">
                  تأكد من تفعيل تسريع الرسوميات في المتصفح ثم أعد تحميل الصفحة لاستعادة المعركة.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-amber-500"
                >
                  إعادة تحميل المحرك
                </button>
              </div>
            )}

            {/* Static Smart Director Camera Badge (No backdrop-blur, no pulsing dots!) */}
            {directorLabel && hud.phase !== 'VICTORY_COUNTDOWN' && !webglLost && (
              <button
                type="button"
                onClick={() => handleSelectCamera('director')}
                title="اضغط للعودة الفورية إلى المخرج الذكي"
                className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-[#0c1013]/88 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition-colors hover:border-amber-400/70"
              >
                <Camera className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{directorLabel}</span>
              </button>
            )}

            {/* Compact Interactive Tactical Mini-Map Radar (zero React re-renders, click to jump camera!) */}
            {!streamerMode && hud.phase !== 'VICTORY_COUNTDOWN' && !webglLost && (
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
                    const wx = (nx - 0.5) * THEATER_W;
                    const wz = (ny - 0.5) * THEATER_D;
                    engineRef.current?.panCameraToWorld(wx, wz);
                  }}
                  className="block cursor-crosshair"
                />
                <div className="flex items-center justify-between border-t border-[#1f2930] px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
                  <span className="text-red-400">أحمر</span>
                  <span>رادار 5.6×3.2 كم</span>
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
                      {INITIAL_ARMY_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectArmyPreset(p.id)}
                          className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                            (settings.initialArmyPreset ?? 'small') === p.id
                              ? 'bg-sky-500/25 text-sky-200'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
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

          {/* Pure ECS Quick Camera Preset Strip */}
          {!streamerMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2930] bg-[#101518] px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex items-center gap-1 pl-1 text-[11px] font-bold text-slate-400">
                  <Camera className="h-3.5 w-3.5" />
                  الكاميرا:
                </span>
                {NEXTGEN_QUICK_CAMERAS.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => handleSelectCamera(btn.id)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      nextGenCamPreset === btn.id
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-[#263139] bg-[#161e23] text-slate-300 hover:bg-[#1f2930]'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
              <div className="hidden text-[10px] text-slate-400 xl:block">
                اسحب للتدوير • زر يمين للتحريك • عجلة الماوس للتقريب • اضغط الرادار للانتقال السريع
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
            onToggleSim={handleToggleSim}
            onTogglePause={handleTogglePause}
            onRestartRound={handleRestartRound}
            onResetWins={handleResetWins}
            onSpawn={handleSpawn}
            onStressWave={handleStressWave}
            thumbVersions={thumbVersions}
            baseThumbVersion={baseThumbVersion}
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
      {!streamerMode && (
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
          onChangeDoctrine={handleChangeDoctrine}
          onRunBenchmark={handleRunBenchmark}
          onSelectCamera={handleSelectCamera}
          onUploadGlb={handleUploadGlb}
          onOpenDiscovery={handleOpenDiscovery}
          onClearAsset={handleClearAsset}
          onRotateUnit={handleRotateUnit}
          thumbVersions={thumbVersions}
          baseThumbVersion={baseThumbVersion}
        />
      )}
      <AssetDiscoveryModal
        open={discoveryOpen}
        initialUnitType={discoveryUnit}
        initialCategory={discoveryCategory}
        onClose={() => setDiscoveryOpen(false)}
        onAssetApplied={async (slot, glbBuffer, meta) => {
          await engineRef.current?.loadAssetBuffer(slot, glbBuffer, meta);
        }}
        onThumbnailUpdated={bumpThumbVersion}
      />
    </div>
  );
}
