import { memo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Gauge,
  Package,
  RotateCw,
  Save,
  Search,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Team, UnitType } from '../game/types';
import type { UnitAssetManifestEntry } from '../engine/assets/assetRegistry';
import type { AssetCategoryFilter, AssetSlotId } from '../engine/assets/discoveryTypes';
import { syncAllBrowserAssetsToProject } from '../engine/assets/projectSync';
import type { NextGenCameraPreset } from '../engine/rendering/instancedRenderer';
import type { BuildingSlotManifestEntry } from '../engine/rendering/theaterEnvironment';
import {
  DOCTRINE_LABELS_AR,
  type BattleDoctrine,
  type BenchmarkReport,
  type RenderTelemetry,
  type SimTelemetry,
} from '../engine/simulation/types';

interface NextGenHudOverlayProps {
  simTelemetry: SimTelemetry | null;
  renderTelemetry: RenderTelemetry | null;
  assetManifest: UnitAssetManifestEntry[];
  buildingManifest: BuildingSlotManifestEntry[];
  benchActive: boolean;
  benchProgress: number;
  benchReport: BenchmarkReport | null;
  redDoctrine: BattleDoctrine;
  blueDoctrine: BattleDoctrine;
  onChangeDoctrine: (team: Team, doctrine: BattleDoctrine) => void;
  onRunBenchmark: (units: number) => void;
  onSelectCamera: (preset: NextGenCameraPreset) => void;
  onUploadGlb: (slot: AssetSlotId, file: File) => void;
  onOpenDiscovery: (slot?: AssetSlotId, category?: AssetCategoryFilter) => void;
  onClearAsset: (slot: AssetSlotId) => void;
  onRotateUnit?: (unit: UnitType) => void;
  thumbVersions?: Partial<Record<AssetSlotId, number>>;
  baseThumbVersion?: number;
}

const BENCH_TIERS = [500, 2000, 5000, 10000] as const;

const CAM_BUTTONS: { id: NextGenCameraPreset; label: string }[] = [
  { id: 'director', label: 'المخرج الذكي (تلقائي)' },
  { id: 'frontline', label: 'أعنف اشتباك' },
  { id: 'overview', label: 'المسرح الكامل' },
  { id: 'red_hq', label: 'قيادة الأحمر الخلفية' },
  { id: 'red_defense_line', label: 'دفاع الأحمر' },
  { id: 'blue_hq', label: 'قيادة الأزرق الخلفية' },
  { id: 'blue_defense_line', label: 'دفاع الأزرق' },
  { id: 'north_flank', label: 'الجناح الشمالي' },
  { id: 'south_flank', label: 'الجناح الجنوبي' },
];

const DOCTRINES: BattleDoctrine[] = [
  'balanced',
  'blitz_flank',
  'defense_in_depth',
  'all_out_assault',
];

export const NextGenHudOverlay = memo(function NextGenHudOverlay({
  simTelemetry,
  renderTelemetry,
  assetManifest,
  buildingManifest,
  benchActive,
  benchProgress,
  benchReport,
  redDoctrine,
  blueDoctrine,
  onChangeDoctrine,
  onRunBenchmark,
  onSelectCamera,
  onUploadGlb,
  onOpenDiscovery,
  onClearAsset,
  onRotateUnit,
  thumbVersions,
  baseThumbVersion = 1,
}: NextGenHudOverlayProps) {
  const [dockOpen, setDockOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'assets' | 'bench' | 'doctrine' | 'cam'>('assets');
  const [assetGroup, setAssetGroup] = useState<'units' | 'buildings'>('units');
  const [syncingRepo, setSyncingRepo] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadTypeRef = useRef<AssetSlotId | null>(null);

  const handleSaveAllToProject = async () => {
    setSyncingRepo(true);
    setSyncMsg(null);
    try {
      const summary = await syncAllBrowserAssetsToProject();
      if (summary.savedCount === 0 && summary.errors.length === 0) {
        setSyncMsg('لا توجد نماذج مربوطة بعد في متصفحك لحفظها.');
      } else if (summary.errors.length > 0) {
        setSyncMsg(`تم حفظ ${summary.savedCount} في المشروع · أخطاء: ${summary.errors.length}`);
      } else {
        setSyncMsg(`تم حفظ ${summary.savedCount} نموذج + صورها داخل public/ — جاهزة للـ GitHub Push.`);
      }
    } catch {
      setSyncMsg('تعذر الحفظ في ملفات المشروع.');
    } finally {
      setSyncingRepo(false);
    }
  };

  const loadedGlbCount = assetManifest.filter((a) => a.status === 'loaded_glb').length;
  const loadedBldCount = buildingManifest.filter((b) => b.status === 'loaded_glb').length;

  const triggerUpload = (slot: AssetSlotId) => {
    pendingUploadTypeRef.current = slot;
    fileInputRef.current?.click();
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex flex-col items-center px-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf,.zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const unit = pendingUploadTypeRef.current;
          if (file && unit) {
            onUploadGlb(unit, file);
          }
          e.target.value = '';
        }}
      />

      {/* Collapse Toggle + Compact Live Engineering Telemetry Strip (No backdrop-blur over WebGL) */}
      <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-3 rounded-t-lg border border-b-0 border-[#2b3742] bg-[#0b0f13]/95 px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-200">
        <span className="flex items-center gap-1 text-emerald-300">
          <Activity className="h-3.5 w-3.5" />
          FPS: {renderTelemetry?.fps ?? 0}
        </span>
        <span className="text-slate-400">
          Units: <strong className="text-white">{simTelemetry?.activeUnits ?? 0}</strong>
        </span>
        <span className="text-slate-400">
          Sim: <strong className="text-amber-300">{simTelemetry?.simStepMs.toFixed(2) ?? '0.00'}ms</strong>
        </span>
        <span className="text-slate-400">
          Draw: <strong className="text-sky-300">{renderTelemetry?.drawCalls ?? 0}</strong>
        </span>
        <span className="hidden text-slate-400 sm:inline">
          Culled: <strong className="text-slate-200">{renderTelemetry?.culledCount ?? 0}</strong>
        </span>
        <span className="hidden text-slate-400 md:inline">
          GLB: <strong className={loadedGlbCount > 0 ? 'text-emerald-300' : 'text-amber-300'}>{loadedGlbCount}/8</strong>
        </span>
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="flex items-center gap-1 rounded border border-[#2f3d48] bg-[#161e26] px-2 py-0.5 font-sans text-[10px] font-bold text-slate-200 hover:bg-[#1f2933]"
        >
          {dockOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {dockOpen ? 'إخفاء' : 'إظهار'}
        </button>
      </div>

      {/* Main Collapsible Unified Bottom Control Dock */}
      {dockOpen && (
        <div className="pointer-events-auto w-full max-w-[960px] rounded-xl border border-[#2b3742] bg-[#0d1217]/95 p-3 text-xs shadow-2xl">
          {/* Dock Tabs */}
          <div className="mb-2.5 flex flex-wrap items-center gap-1.5 border-b border-[#1d2730] pb-2">
            <button
              type="button"
              onClick={() => setActiveTab('bench')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                activeTab === 'bench'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              اختبار الأداء الفعلي
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assets')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                activeTab === 'assets'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              مكتبة الأصول المجانية ({loadedGlbCount}/8 · {loadedBldCount}/6)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('doctrine')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                activeTab === 'doctrine'
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              العقيدة العسكرية والتكتيك
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('cam')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                activeTab === 'cam'
                  ? 'bg-slate-200/15 text-white border border-slate-400/35'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              زوايا المسرح (4×2.4 كم)
            </button>
          </div>

          {/* Tab 1: Real Measurable Benchmark Suite */}
          {activeTab === 'bench' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-300">تشغيل اختبار حقيقي:</span>
                  {BENCH_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      disabled={benchActive}
                      onClick={() => onRunBenchmark(tier)}
                      className="rounded-md border border-[#30404e] bg-[#161f27] px-2.5 py-1 font-mono text-[11px] font-bold text-white hover:bg-[#1f2b36] disabled:opacity-50"
                    >
                      {tier.toLocaleString('en-US')} جندي
                    </button>
                  ))}
                </div>
                {benchActive && (
                  <span className="font-mono text-[11px] text-amber-300">
                    جاري القياس الفعلي... {benchProgress}%
                  </span>
                )}
              </div>

              {benchReport ? (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#1f2a33] bg-[#0a0e12] p-2.5 font-mono text-[11px] tabular-nums sm:grid-cols-4">
                  <div>
                    <div className="text-[10px] text-slate-400">الوحدات / AVG FPS</div>
                    <div className="font-bold text-emerald-300">
                      {benchReport.actualUnits.toLocaleString('en-US')} / {benchReport.avgFps}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">P95 Frame / Sim</div>
                    <div className="font-bold text-amber-300">
                      {benchReport.p95FrameMs}ms / {benchReport.avgSimMs}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Draw Calls / Tris</div>
                    <div className="font-bold text-sky-300">
                      {benchReport.avgDrawCalls} / {benchReport.avgTriangles.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Culled / LOD (0-1-2)</div>
                    <div className="font-bold text-slate-200">
                      {benchReport.avgCulledPct}% ({benchReport.lod0Avg}/{benchReport.lod1Avg}/{benchReport.lod2Avg})
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-[#1f2a33] bg-[#0a0e12] px-3 py-2 text-[11px] text-slate-400">
                  لم يُشغَّل أي اختبار بعد. اضغط على عدد الوحدات أعلاه لقياس الأداء الفعلي على جهازك (FPS، P95، Draw Calls، Culling، LOD).
                </div>
              )}
              {simTelemetry && (
                <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-slate-400 tabular-nums">
                  <span>تقدّم: {simTelemetry.orderCounts.ADVANCE}</span>
                  <span>دفاع: {simTelemetry.orderCounts.DEFEND}</span>
                  <span>التفاف: {simTelemetry.flankingCount}</span>
                  <span>اشتباك: {simTelemetry.orderCounts.ENGAGE}</span>
                  <span>انسحاب: {simTelemetry.retreatingCount}</span>
                  <span>مدمّر: {simTelemetry.destroyedTotal}</span>
                  <span>مقذوفات: {simTelemetry.projectilesActive}</span>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Free Military 3D Asset Library & Discovery Launcher */}
          {activeTab === 'assets' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setAssetGroup('units')}
                    className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                      assetGroup === 'units'
                        ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                        : 'border-[#273440] bg-[#141c24] text-slate-400 hover:text-white'
                    }`}
                  >
                    وحدات الجيش ({loadedGlbCount}/8)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssetGroup('buildings')}
                    className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                      assetGroup === 'buildings'
                        ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                        : 'border-[#273440] bg-[#141c24] text-slate-400 hover:text-white'
                    }`}
                  >
                    مباني وبيئة المسرح ({loadedBldCount}/6)
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenDiscovery('infantry', 'soldier')}
                    className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                  >
                    <Search className="h-3.5 w-3.5" />
                    بحث عن جنود مجانيين
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDiscovery('bunker', 'building')}
                    className="flex items-center gap-1 rounded-md border border-[#344656] bg-[#18232d] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-[#22303d]"
                  >
                    <Search className="h-3.5 w-3.5" />
                    مبانٍ وتحصينات مجانية
                  </button>
                  <button
                    type="button"
                    disabled={syncingRepo}
                    onClick={() => void handleSaveAllToProject()}
                    className="flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-600/20 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-600/30 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {syncingRepo ? 'جاري الحفظ...' : 'حفظ كل الاختيارات لـ GitHub'}
                  </button>
                </div>
              </div>
              {syncMsg && (
                <div className="rounded border border-sky-500/40 bg-sky-950/40 px-2.5 py-1 text-[11px] font-semibold text-sky-200">
                  {syncMsg}
                </div>
              )}

              {assetGroup === 'units' ? (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {assetManifest.map((item) => (
                    <div
                      key={item.type}
                      className="flex flex-col justify-between gap-1.5 rounded-lg border border-[#22303b] bg-[#10161d] p-2"
                    >
                      <div className="flex items-center gap-2">
                        {item.status === 'loaded_glb' && (
                          <div className="h-9 w-9 shrink-0 overflow-hidden rounded border border-[#2b3c4a] bg-[#0a0f14]">
                            <img
                              key={`${item.type}-${thumbVersions?.[item.type] ?? baseThumbVersion}-${item.assetId ?? ''}`}
                              src={`/thumbnails/${item.type}.webp?v=${thumbVersions?.[item.type] ?? baseThumbVersion}`}
                              alt={item.labelAr}
                              className="h-full w-full object-cover"
                              onLoad={(e) => {
                                e.currentTarget.style.display = '';
                              }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] font-bold text-white">
                            {item.labelAr}
                          </div>
                          <div
                            className={`truncate text-[10px] font-mono ${
                              item.status === 'loaded_glb'
                                ? 'text-emerald-300'
                                : item.status === 'error'
                                ? 'text-red-400'
                                : 'text-amber-300'
                            }`}
                            title={item.licenseLabel || item.fileName}
                          >
                            {item.status === 'loaded_glb'
                              ? `${item.triangles?.toLocaleString('en-US') ?? 0} tri · ${item.licenseLabel || 'GLB'}`
                              : item.status === 'loading'
                              ? 'جاري التحميل...'
                              : item.status === 'error'
                              ? 'خطأ في الملف'
                              : 'رمز تكتيكي مؤقت'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDiscovery(
                              item.type,
                              item.type === 'infantry' || item.type === 'rpg'
                                ? 'soldier'
                                : item.type
                            )
                          }
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          <Search className="h-3 w-3" />
                          بحث
                        </button>
                        {item.status === 'loaded_glb' && onRotateUnit && (
                          <button
                            type="button"
                            onClick={() => onRotateUnit(item.type)}
                            title="تدوير اتجاه النموذج 90°"
                            className="flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/15 px-1 py-1 font-mono text-[9px] font-bold text-amber-200 hover:bg-amber-500/25"
                          >
                            <RotateCw className="h-2.5 w-2.5" />
                            {item.yawOffsetDeg ?? 0}°
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => triggerUpload(item.type)}
                          title="رفع GLB / glTF / ZIP محلي"
                          className="flex items-center justify-center rounded border border-[#2f3f4d] bg-[#18222c] p-1 text-slate-200 hover:bg-[#22303e]"
                        >
                          <Upload className="h-3 w-3" />
                        </button>
                        {item.status === 'loaded_glb' && (
                          <button
                            type="button"
                            onClick={() => onClearAsset(item.type)}
                            title="إزالة النموذج"
                            className="flex items-center justify-center rounded border border-red-500/35 bg-red-950/40 p-1 text-red-300 hover:bg-red-900/50"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {buildingManifest.map((item) => (
                    <div
                      key={item.slot}
                      className="flex flex-col justify-between gap-1.5 rounded-lg border border-[#22303b] bg-[#10161d] p-2"
                    >
                      <div className="flex items-center gap-2">
                        {item.status === 'loaded_glb' && (
                          <div className="h-9 w-9 shrink-0 overflow-hidden rounded border border-[#2b3c4a] bg-[#0a0f14]">
                            <img
                              key={`${item.slot}-${thumbVersions?.[item.slot] ?? baseThumbVersion}-${item.assetId ?? ''}`}
                              src={`/thumbnails/${item.slot}.webp?v=${thumbVersions?.[item.slot] ?? baseThumbVersion}`}
                              alt={item.labelAr}
                              className="h-full w-full object-cover"
                              onLoad={(e) => {
                                e.currentTarget.style.display = '';
                              }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] font-bold text-white">
                            {item.labelAr}
                          </div>
                          <div
                            className={`truncate text-[10px] font-mono ${
                              item.status === 'loaded_glb'
                                ? 'text-emerald-300'
                                : item.status === 'error'
                                ? 'text-red-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {item.status === 'loaded_glb'
                              ? `${item.anchorCount} موقع · ${item.triangles?.toLocaleString('en-US') ?? 0} tri`
                              : item.status === 'loading'
                              ? 'جاري التحميل...'
                              : item.status === 'error'
                              ? 'خطأ في الملف'
                              : `${item.anchorCount} موقع جاهز لنموذج GLB`}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenDiscovery(item.slot, 'building')}
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          <Search className="h-3 w-3" />
                          بحث مجاني
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerUpload(item.slot)}
                          title="رفع GLB / glTF / ZIP محلي"
                          className="flex items-center justify-center rounded border border-[#2f3f4d] bg-[#18222c] p-1 text-slate-200 hover:bg-[#22303e]"
                        >
                          <Upload className="h-3 w-3" />
                        </button>
                        {item.status === 'loaded_glb' && (
                          <button
                            type="button"
                            onClick={() => onClearAsset(item.slot)}
                            title="إزالة النموذج"
                            className="flex items-center justify-center rounded border border-red-500/35 bg-red-950/40 p-1 text-red-300 hover:bg-red-900/50"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Military Doctrine Controls */}
          {activeTab === 'doctrine' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-red-500/30 bg-[#12161b] p-2.5">
                <div className="mb-1.5 text-[11px] font-bold text-red-400">عقيدة الفريق الأحمر</div>
                <div className="flex flex-wrap gap-1.5">
                  {DOCTRINES.map((doc) => (
                    <button
                      key={`r-${doc}`}
                      type="button"
                      onClick={() => onChangeDoctrine('red', doc)}
                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                        redDoctrine === doc
                          ? 'border-red-500 bg-red-500/20 text-red-200'
                          : 'border-[#273440] bg-[#171f27] text-slate-300 hover:text-white'
                      }`}
                    >
                      {DOCTRINE_LABELS_AR[doc]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-blue-500/30 bg-[#12161b] p-2.5">
                <div className="mb-1.5 text-[11px] font-bold text-blue-400">عقيدة الفريق الأزرق</div>
                <div className="flex flex-wrap gap-1.5">
                  {DOCTRINES.map((doc) => (
                    <button
                      key={`b-${doc}`}
                      type="button"
                      onClick={() => onChangeDoctrine('blue', doc)}
                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                        blueDoctrine === doc
                          ? 'border-blue-500 bg-blue-500/20 text-blue-200'
                          : 'border-[#273440] bg-[#171f27] text-slate-300 hover:text-white'
                      }`}
                    >
                      {DOCTRINE_LABELS_AR[doc]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: Theater Camera Presets */}
          {activeTab === 'cam' && (
            <div className="flex flex-wrap gap-1.5">
              {CAM_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => onSelectCamera(btn.id)}
                  className="rounded-md border border-[#2d3b47] bg-[#161f27] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#1f2b36]"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
