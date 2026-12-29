import { memo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  MAP_CATALOG,
  MAP_ORDER,
  MapId,
  Team,
  UNIT_ORDER,
  UNIT_SPECS,
  UnitType,
} from '../game/types';

interface ControlDeckProps {
  redTeamName: string;
  blueTeamName: string;
  paused: boolean;
  simActive: boolean;
  currentMapId: MapId;
  onSelectMap: (mapId: MapId) => void;
  onToggleSim: () => void;
  onTogglePause: () => void;
  onRestartRound: () => void;
  onResetWins: () => void;
  onSpawn: (team: Team, unit: UnitType, sender: string, count?: number) => void;
  onStressWave: (team: Team) => void;
  thumbVersions?: Partial<Record<UnitType, number>>;
  baseThumbVersion?: number;
}

const QUICK_NAMES = ['علي', 'سارة', 'خالد', 'نور', 'سامي', 'ريم', 'فهد', 'لينا'];

export const ControlDeck = memo(function ControlDeck({
  redTeamName,
  blueTeamName,
  paused,
  simActive,
  currentMapId,
  onSelectMap,
  onToggleSim,
  onTogglePause,
  onRestartRound,
  onResetWins,
  onSpawn,
  onStressWave,
  thumbVersions,
  baseThumbVersion = 1,
}: ControlDeckProps) {
  const [expanded, setExpanded] = useState(true);
  const [senderName, setSenderName] = useState('متابع_تجريبي');

  const resolveSender = () => {
    const cleaned = senderName.trim();
    if (cleaned) return cleaned;
    return QUICK_NAMES[Math.floor(Math.random() * QUICK_NAMES.length)];
  };

  return (
    <section className="mx-auto w-full max-w-[1440px] rounded-xl border border-[#222c33] bg-[#13191d] shadow-lg">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f282f] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-bold text-white hover:text-amber-300"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            لوحة الاختبار والتحكم اليدوي
          </button>

          {/* Quick map switcher */}
          <div className="flex items-center gap-1 rounded-md bg-[#0e1316] p-0.5">
            {MAP_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectMap(id)}
                className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                  currentMapId === id
                    ? 'bg-[#253038] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {MAP_CATALOG[id].labelAr}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            placeholder="اسم الداعم..."
            maxLength={18}
            className="w-28 rounded-md border border-[#2a353d] bg-[#0e1316] px-2.5 py-1 text-xs text-white focus:border-[#3b82f6] focus:outline-none"
          />

          <button
            type="button"
            onClick={onToggleSim}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-bold transition-colors ${
              simActive
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-emerald-500/40 bg-emerald-600/15 text-emerald-300 hover:bg-emerald-600/25'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            {simActive ? 'إيقاف محاكاة اللايف' : 'محاكاة لايف حقيقي'}
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-[#2a353d] bg-[#1b2329] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#253038]"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'متابعة' : 'إيقاف'}
          </button>

          <button
            type="button"
            onClick={onRestartRound}
            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-[#2a353d] bg-[#1b2329] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#253038]"
            title="إعادة تهيئة الخريطة والجيوش لبدء جولة جديدة"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            جولة جديدة
          </button>

          <span className="h-4 w-px bg-[#2a353d]" aria-hidden="true" />

          <button
            type="button"
            onClick={onResetWins}
            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-red-900/45 bg-[#1a1315] px-2.5 py-1.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-950/50"
            title="تصفير عداد الفوز فقط (0:0) دون المساس بالجيش أو الجولة الحالية"
          >
            تصفير الجولات
          </button>
        </div>
      </div>

      {expanded && (
        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          {/* Red Team Controls (8 units) */}
          <div className="space-y-2.5 rounded-lg border border-red-900/35 bg-[#101417] p-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-red-400">{redTeamName} (القاعدة اليسرى)</div>
              <button
                type="button"
                onClick={() => onStressWave('red')}
                className="flex items-center gap-1 rounded border border-red-500/30 bg-red-600/10 px-2 py-1 text-[11px] font-semibold text-red-300 transition-colors hover:bg-red-600/20"
              >
                <ShieldAlert className="h-3 w-3" />
                هجوم شامل
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
              {UNIT_ORDER.map((unit) => {
                const spec = UNIT_SPECS[unit];
                return (
                  <button
                    key={`red-${unit}`}
                    type="button"
                    onClick={() => onSpawn('red', unit, resolveSender())}
                    className="relative flex flex-col items-center justify-center gap-0.5 rounded-md border border-red-500/25 bg-[#1a1315] px-1 py-1.5 text-center transition-colors hover:border-red-500/60 hover:bg-red-600/20 active:scale-[0.98]"
                  >
                    <span className="absolute left-1 top-1 rounded bg-red-600/80 px-1 font-mono text-[8px] font-bold leading-tight text-white">
                      ×{spec.spawnCount}
                    </span>
                    <div className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded border border-red-500/20 bg-[#0d1014]">
                      <Crosshair className="h-3.5 w-3.5 text-red-400/60" />
                      <img
                        key={`red-${unit}-${thumbVersions?.[unit] ?? baseThumbVersion}`}
                        src={`/thumbnails/${unit}.webp?v=${thumbVersions?.[unit] ?? baseThumbVersion}`}
                        alt={spec.shortAr}
                        className="absolute inset-0 h-full w-full object-cover"
                        onLoad={(e) => {
                          e.currentTarget.style.display = '';
                        }}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                    <span className="w-full truncate text-[10px] font-bold text-red-100">
                      {spec.shortAr}
                    </span>
                    <span className="w-full truncate text-[8px] text-red-300/75">{spec.tierLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blue Team Controls (8 units) */}
          <div className="space-y-2.5 rounded-lg border border-blue-900/35 bg-[#101417] p-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-blue-400">{blueTeamName} (القاعدة اليمنى)</div>
              <button
                type="button"
                onClick={() => onStressWave('blue')}
                className="flex items-center gap-1 rounded border border-blue-500/30 bg-blue-600/10 px-2 py-1 text-[11px] font-semibold text-blue-300 transition-colors hover:bg-blue-600/20"
              >
                <Sparkles className="h-3 w-3" />
                هجوم شامل
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
              {UNIT_ORDER.map((unit) => {
                const spec = UNIT_SPECS[unit];
                return (
                  <button
                    key={`blue-${unit}`}
                    type="button"
                    onClick={() => onSpawn('blue', unit, resolveSender())}
                    className="relative flex flex-col items-center justify-center gap-0.5 rounded-md border border-blue-500/25 bg-[#12161d] px-1 py-1.5 text-center transition-colors hover:border-blue-500/60 hover:bg-blue-600/20 active:scale-[0.98]"
                  >
                    <span className="absolute left-1 top-1 rounded bg-blue-600/80 px-1 font-mono text-[8px] font-bold leading-tight text-white">
                      ×{spec.spawnCount}
                    </span>
                    <div className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded border border-blue-500/20 bg-[#0d1014]">
                      <Crosshair className="h-3.5 w-3.5 text-blue-400/60" />
                      <img
                        key={`blue-${unit}-${thumbVersions?.[unit] ?? baseThumbVersion}`}
                        src={`/thumbnails/${unit}.webp?v=${thumbVersions?.[unit] ?? baseThumbVersion}`}
                        alt={spec.shortAr}
                        className="absolute inset-0 h-full w-full object-cover"
                        onLoad={(e) => {
                          e.currentTarget.style.display = '';
                        }}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                    <span className="w-full truncate text-[10px] font-bold text-blue-100">
                      {spec.shortAr}
                    </span>
                    <span className="w-full truncate text-[8px] text-blue-300/75">{spec.tierLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
