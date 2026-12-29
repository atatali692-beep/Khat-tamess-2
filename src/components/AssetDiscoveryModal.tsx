import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Eye,
  FolderArchive,
  Loader2,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { UnitType } from '../game/types';
import {
  bindAssetToUnit,
  deleteAssetFromLibrary,
  getAssetById,
  listLibraryAssetMetas,
  saveAssetToLibrary,
  type SavedLibraryAssetMeta,
} from '../engine/assets/assetLibraryDb';
import type {
  AssetCategoryFilter,
  AssetSlotId,
  AssetSourceStatus,
  DiscoveredAsset,
  DiscoverySearchResponse,
} from '../engine/assets/discoveryTypes';
import {
  downloadAndPackDiscoveredAsset,
  importLocalModelFile,
} from '../engine/assets/glbImporter';
import { saveSlotToProjectFiles, uploadSlotThumbnail } from '../engine/assets/projectSync';
import { captureGlbThumbnailWebp } from '../engine/assets/thumbnailGenerator';
import { AssetPreview3D } from './AssetPreview3D';

interface AssetDiscoveryModalProps {
  open: boolean;
  initialUnitType?: AssetSlotId;
  initialCategory?: AssetCategoryFilter;
  onClose: () => void;
  onAssetApplied: (
    slot: AssetSlotId,
    glbBuffer: ArrayBuffer,
    meta: { fileName: string; assetId: string; source: string; licenseLabel: string }
  ) => Promise<void>;
  onThumbnailUpdated?: (slot: AssetSlotId) => void;
}

const QUICK_CATEGORIES: { id: AssetCategoryFilter; label: string }[] = [
  { id: 'soldier', label: 'بحث عن جنود مجانيين' },
  { id: 'tank', label: 'دبابات قتالية' },
  { id: 'apc', label: 'مدرعات وناقلات' },
  { id: 'jet', label: 'طائرات نفاثة' },
  { id: 'heli', label: 'مروحيات هجومية' },
  { id: 'artillery', label: 'مدفعية وراجمات' },
  { id: 'sam', label: 'دفاع جوي' },
  { id: 'building', label: 'مبانٍ وتحصينات' },
];

const UNIT_OPTIONS: { id: AssetSlotId; label: string }[] = [
  { id: 'infantry', label: 'وحدة: جندي مشاة' },
  { id: 'rpg', label: 'وحدة: رامي RPG' },
  { id: 'apc', label: 'وحدة: مدرّعة IFV' },
  { id: 'tank', label: 'وحدة: دبابة MBT' },
  { id: 'sam', label: 'وحدة: دفاع جوي SAM' },
  { id: 'artillery', label: 'وحدة: راجمة صواريخ' },
  { id: 'heli', label: 'وحدة: مروحية هجومية' },
  { id: 'jet', label: 'وحدة: مقاتلة نفاثة' },
  { id: 'hq_command', label: 'مبنى: القيادة الخلفية HQ' },
  { id: 'barracks', label: 'مبنى: ثكنات الجنود' },
  { id: 'bunker', label: 'مبنى: ملاجئ وتحصينات' },
  { id: 'watchtower', label: 'مبنى: أبراج مراقبة' },
  { id: 'depot', label: 'مبنى: مستودعات إمداد' },
  { id: 'env_rock', label: 'بيئة: صخور وتضاريس' },
];

function unitToCategory(slot?: AssetSlotId): AssetCategoryFilter {
  if (!slot) return 'soldier';
  if (slot === 'infantry' || slot === 'rpg') return 'soldier';
  if (
    slot === 'hq_command' ||
    slot === 'barracks' ||
    slot === 'bunker' ||
    slot === 'watchtower' ||
    slot === 'depot' ||
    slot === 'env_rock'
  ) {
    return 'building';
  }
  return slot;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetDiscoveryModal({
  open,
  initialUnitType = 'infantry',
  initialCategory,
  onClose,
  onAssetApplied,
  onThumbnailUpdated,
}: AssetDiscoveryModalProps) {
  const [modalTab, setModalTab] = useState<'discover' | 'library' | 'sources'>('discover');
  const [category, setCategory] = useState<AssetCategoryFilter>(
    initialCategory ?? unitToCategory(initialUnitType)
  );
  const [targetUnit, setTargetUnit] = useState<AssetSlotId>(initialUnitType);
  const [queryText, setQueryText] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'mint' | 'polyhaven' | 'sketchfab'>('all');
  const [commercialOnly, setCommercialOnly] = useState(true);

  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchData, setSearchData] = useState<DiscoverySearchResponse | null>(null);
  const [sources, setSources] = useState<AssetSourceStatus[]>([]);

  const [selectedAsset, setSelectedAsset] = useState<DiscoveredAsset | null>(null);
  const [previewBuffer, setPreviewBuffer] = useState<ArrayBuffer | null>(null);
  const [previewEmbedUrl, setPreviewEmbedUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);

  const [importingId, setImportingId] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(
    null
  );
  const [importedLocalAsset, setImportedLocalAsset] = useState<{
    meta: SavedLibraryAssetMeta;
    appliedSlot: AssetSlotId;
    syncOk: boolean;
    syncError?: string;
  } | null>(null);

  const [libraryItems, setLibraryItems] = useState<SavedLibraryAssetMeta[]>([]);
  const localFileRef = useRef<HTMLInputElement | null>(null);

  const refreshLibrary = useCallback(async () => {
    try {
      const metas = await listLibraryAssetMetas();
      setLibraryItems(metas);
    } catch {
      // ignore
    }
  }, []);

  const runSearch = useCallback(
    async (opts?: {
      cat?: AssetCategoryFilter;
      q?: string;
      src?: 'all' | 'mint' | 'polyhaven' | 'sketchfab';
      comm?: boolean;
    }) => {
      const c = opts?.cat ?? category;
      const q = opts?.q ?? queryText;
      const src = opts?.src ?? sourceFilter;
      const comm = opts?.comm ?? commercialOnly;

      setSearching(true);
      setSearchError(null);
      setActionStatus(null);
      try {
        const params = new URLSearchParams({
          category: c,
          q,
          source: src,
          commercialOnly: String(comm),
        });
        const res = await fetch(`/api/assets/search?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as DiscoverySearchResponse;
        setSearchData(data);
        if (data.results.length === 0) {
          setSelectedAsset(null);
          setPreviewBuffer(null);
          setPreviewEmbedUrl(null);
        }
      } catch (err) {
        setSearchError(
          `فشل البحث عن النماذج المجانية: ${err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم'}`
        );
      } finally {
        setSearching(false);
      }
    },
    [category, queryText, sourceFilter, commercialOnly]
  );

  useEffect(() => {
    if (!open) return;
    setTargetUnit(initialUnitType);
    const nextCat = initialCategory ?? unitToCategory(initialUnitType);
    setCategory(nextCat);
    setModalTab('discover');
    void refreshLibrary();
    void fetch('/api/assets/sources')
      .then((r) => r.json())
      .then((d: { sources?: AssetSourceStatus[] }) => {
        if (d.sources) setSources(d.sources);
      })
      .catch(() => undefined);
    void runSearch({ cat: nextCat, q: '' });
  }, [open, initialUnitType, initialCategory]);

  if (!open) return null;

  const handlePreview = async (asset: DiscoveredAsset) => {
    setImportedLocalAsset(null);
    setSelectedAsset(asset);
    setPreviewTitle(asset.name);
    setActionStatus(null);

    if (asset.source === 'sketchfab' && asset.embedUrl) {
      setPreviewBuffer(null);
      setPreviewEmbedUrl(asset.embedUrl);
      return;
    }

    setPreviewEmbedUrl(null);
    setPreviewLoading(true);
    try {
      // Check IndexedDB cache first so we never re-download!
      const cached = await getAssetById(asset.id);
      if (cached) {
        setPreviewBuffer(cached.glbBuffer);
        setActionStatus({
          type: 'info',
          text: 'تم تحميل المعاينة من المكتبة المحلية بدون إعادة تنزيل.',
        });
        return;
      }

      const packed = await downloadAndPackDiscoveredAsset(asset, (msg) =>
        setActionStatus({ type: 'info', text: msg })
      );
      setPreviewBuffer(packed.glbBuffer);
      // Save immediately in local cache (not yet bound until user clicks "أضف للعبة")
      await saveAssetToLibrary({
        id: asset.id,
        name: asset.name,
        source: asset.source,
        sourceUrl: asset.viewerUrl,
        author: asset.author,
        licenseLabel: asset.license.label,
        licenseSlug: asset.license.slug,
        commercialAllowed: asset.license.commercialAllowed,
        attributionRequired: asset.license.attributionRequired,
        attributionText: asset.license.attributionText,
        thumbnailUrl: asset.thumbnailUrl,
        glbBuffer: packed.glbBuffer,
        byteSize: packed.byteSize,
        triangles: packed.triangles,
        hasPbrMaps: packed.hasPbrMaps,
        savedAt: Date.now(),
      });
      await refreshLibrary();
      setActionStatus({
        type: 'ok',
        text: `تم تحميل المعاينة وحفظها محلياً (${packed.triangles.toLocaleString('en-US')} مثلث).`,
      });
    } catch (err) {
      setActionStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'فشل تحميل المعاينة ثلاثية الأبعاد',
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleImportAndApply = async (asset: DiscoveredAsset) => {
    if (!asset.license.commercialAllowed && commercialOnly) {
      setActionStatus({
        type: 'err',
        text: 'هذا النموذج غير مرخّص للاستخدام التجاري.',
      });
      return;
    }

    setImportingId(asset.id);
    setActionStatus({ type: 'info', text: 'جاري فحص المكتبة المحلية...' });
    try {
      let cached = await getAssetById(asset.id);
      let glbBuffer: ArrayBuffer;
      let triangles: number;
      let byteSize: number;
      let hasPbrMaps: boolean;

      if (cached) {
        glbBuffer = cached.glbBuffer;
        triangles = cached.triangles;
        byteSize = cached.byteSize;
        hasPbrMaps = cached.hasPbrMaps;
      } else {
        const packed = await downloadAndPackDiscoveredAsset(asset, (msg) =>
          setActionStatus({ type: 'info', text: msg })
        );
        glbBuffer = packed.glbBuffer;
        triangles = packed.triangles;
        byteSize = packed.byteSize;
        hasPbrMaps = packed.hasPbrMaps;

        await saveAssetToLibrary(
          {
            id: asset.id,
            name: asset.name,
            source: asset.source,
            sourceUrl: asset.viewerUrl,
            author: asset.author,
            licenseLabel: asset.license.label,
            licenseSlug: asset.license.slug,
            commercialAllowed: asset.license.commercialAllowed,
            attributionRequired: asset.license.attributionRequired,
            attributionText: asset.license.attributionText,
            thumbnailUrl: asset.thumbnailUrl,
            glbBuffer,
            byteSize,
            triangles,
            hasPbrMaps,
            assignedUnitType: targetUnit,
            savedAt: Date.now(),
          },
          targetUnit
        );
      }

      await bindAssetToUnit(asset.id, targetUnit);
      const latestAsset = (await getAssetById(asset.id))!;
      const syncRes = await saveSlotToProjectFiles(targetUnit, latestAsset);
      await onAssetApplied(targetUnit, glbBuffer, {
        fileName: `${asset.name}.glb`,
        assetId: asset.id,
        source: asset.sourceLabelAr,
        licenseLabel: asset.license.label,
      });
      onThumbnailUpdated?.(targetUnit);

      setPreviewEmbedUrl(null);
      setPreviewBuffer(glbBuffer);
      setSelectedAsset(asset);
      setPreviewTitle(asset.name);
      await refreshLibrary();

      const targetLabel = UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label ?? targetUnit;
      setActionStatus({
        type: 'ok',
        text: syncRes.ok
          ? `تمت إضافة «${asset.name}» لـ (${targetLabel}) وحفظه داخل ملفات المشروع الجاهزة للـ GitHub.`
          : `تمت إضافة «${asset.name}» محلياً لـ (${targetLabel}). ملاحظة حفظ المشروع: ${syncRes.error}`,
      });
    } catch (err) {
      setActionStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر استيراد النموذج',
      });
    } finally {
      setImportingId(null);
    }
  };

  const handleLocalFileImport = async (file: File) => {
    setImportingId('local-upload');
    setActionStatus({ type: 'info', text: 'جاري قراءة وتحويل الملف إلى GLB...' });
    try {
      const packed = await importLocalModelFile(file, (msg) =>
        setActionStatus({ type: 'info', text: msg })
      );
      const id = `upload-${Date.now()}`;
      const cleanName = file.name.replace(/\.(glb|gltf|zip)$/i, '');
      const localAssetObj = {
        id,
        name: cleanName,
        source: 'upload' as const,
        sourceUrl: '',
        author: 'استيراد محلي',
        licenseLabel: 'مستخدم محلي (تحقق من الترخيص)',
        licenseSlug: 'user-local',
        commercialAllowed: true,
        attributionRequired: false,
        attributionText: 'ملف مستورد محلياً بواسطة المستخدم (من Sketchfab / Fab / جهازك)',
        thumbnailUrl: '',
        glbBuffer: packed.glbBuffer,
        byteSize: packed.byteSize,
        triangles: packed.triangles,
        hasPbrMaps: packed.hasPbrMaps,
        assignedUnitType: targetUnit,
        savedAt: Date.now(),
      };
      await saveAssetToLibrary(localAssetObj, targetUnit);
      const syncRes = await saveSlotToProjectFiles(targetUnit, localAssetObj);
      await onAssetApplied(targetUnit, packed.glbBuffer, {
        fileName: file.name,
        assetId: id,
        source: 'استيراد محلي',
        licenseLabel: 'ملف محلي',
      });
      // Auto-render a real crisp 3D WebP thumbnail straight from the imported GLB!
      const thumbBlob = await captureGlbThumbnailWebp(packed.glbBuffer);
      if (thumbBlob) {
        await uploadSlotThumbnail(targetUnit, thumbBlob);
      }
      onThumbnailUpdated?.(targetUnit);
      setSelectedAsset(null);
      setPreviewEmbedUrl(null);
      setPreviewBuffer(packed.glbBuffer);
      setPreviewTitle(cleanName);
      setImportedLocalAsset({
        meta: {
          id: localAssetObj.id,
          name: localAssetObj.name,
          source: localAssetObj.source,
          sourceUrl: localAssetObj.sourceUrl,
          author: localAssetObj.author,
          licenseLabel: localAssetObj.licenseLabel,
          licenseSlug: localAssetObj.licenseSlug,
          commercialAllowed: localAssetObj.commercialAllowed,
          attributionRequired: localAssetObj.attributionRequired,
          attributionText: localAssetObj.attributionText,
          thumbnailUrl: localAssetObj.thumbnailUrl,
          byteSize: localAssetObj.byteSize,
          triangles: localAssetObj.triangles,
          hasPbrMaps: localAssetObj.hasPbrMaps,
          assignedUnitType: targetUnit,
          savedAt: localAssetObj.savedAt,
        },
        appliedSlot: targetUnit,
        syncOk: syncRes.ok,
        syncError: syncRes.error,
      });
      await refreshLibrary();
      const targetLabel = UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label ?? targetUnit;
      setActionStatus({
        type: syncRes.ok ? 'ok' : 'info',
        text: syncRes.ok
          ? `تمت إضافة «${cleanName}» وتطبيقه مباشرة على (${targetLabel}) وحفظه داخل ملفات المشروع الجاهزة للـ GitHub.`
          : `تمت إضافة «${cleanName}» على (${targetLabel}) محلياً. ملاحظة حفظ المشروع: ${syncRes.error}`,
      });
    } catch (err) {
      setActionStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'فشل استيراد الملف المحلي',
      });
    } finally {
      setImportingId(null);
    }
  };

  const handleBindFromLibrary = async (meta: SavedLibraryAssetMeta, unit: AssetSlotId) => {
    setActionStatus({ type: 'info', text: 'جاري تطبيق النموذج من التخزين المحلي...' });
    try {
      const full = await getAssetById(meta.id);
      if (!full) throw new Error('لم يُعثر على بيانات النموذج في التخزين المحلي');
      await bindAssetToUnit(full.id, unit);
      const syncRes = await saveSlotToProjectFiles(unit, full);
      await onAssetApplied(unit, full.glbBuffer, {
        fileName: `${full.name}.glb`,
        assetId: full.id,
        source: full.source,
        licenseLabel: full.licenseLabel,
      });
      if (!full.thumbnailUrl) {
        const thumbBlob = await captureGlbThumbnailWebp(full.glbBuffer);
        if (thumbBlob) {
          await uploadSlotThumbnail(unit, thumbBlob);
        }
      }
      onThumbnailUpdated?.(unit);
      setPreviewEmbedUrl(null);
      setPreviewBuffer(full.glbBuffer);
      setPreviewTitle(full.name);
      setSelectedAsset(null);
      setImportedLocalAsset({
        meta,
        appliedSlot: unit,
        syncOk: syncRes.ok,
        syncError: syncRes.error,
      });
      const label = UNIT_OPTIONS.find((u) => u.id === unit)?.label ?? unit;
      setActionStatus({
        type: syncRes.ok ? 'ok' : 'info',
        text: syncRes.ok
          ? `تم ربط «${full.name}» بـ (${label}) وحفظه في ملفات المشروع للـ GitHub.`
          : `تم ربط «${full.name}» محلياً بـ (${label}). ملاحظة حفظ المشروع: ${syncRes.error}`,
      });
    } catch (err) {
      setActionStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تطبيق النموذج',
      });
    }
  };

  const handleDeleteFromLibrary = async (id: string) => {
    await deleteAssetFromLibrary(id);
    await refreshLibrary();
    setActionStatus({ type: 'info', text: 'تم حذف النموذج من المكتبة المحلية.' });
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3"
    >
      <input
        ref={localFileRef}
        type="file"
        accept=".glb,.gltf,.zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLocalFileImport(f);
          e.target.value = '';
        }}
      />

      <div className="flex max-h-[92vh] w-full max-w-[1180px] flex-col overflow-hidden rounded-xl border border-[#2b3742] bg-[#0c1116] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2933] bg-[#10161d] px-4 py-3">
          <div>
            <h2 className="text-sm font-extrabold text-white">
              محرك البحث والاستيراد المجاني للأصول العسكرية ثلاثية الأبعاد
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              صفر تكلفة واشتراكات · بحث حي في المصادر المجانية فقط (Mint CC0 · Poly Haven CC0 · Sketchfab · Fab Free) · حفظ محلي دائم
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => localFileRef.current?.click()}
              className="flex items-center gap-1.5 rounded-md border border-[#344656] bg-[#18232d] px-2.5 py-1.5 text-[11px] font-bold text-slate-100 hover:bg-[#22303d]"
            >
              <Upload className="h-3.5 w-3.5" />
              استيراد GLB / ZIP محلي
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#2d3a46] bg-[#172029] p-1.5 text-slate-300 hover:bg-[#212e3b] hover:text-white"
              aria-label="إغلاق"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs & Target Unit Binding Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2933] bg-[#0d1319] px-4 py-2 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setModalTab('discover')}
              className={`rounded-md px-3 py-1.5 text-[11px] font-bold ${
                modalTab === 'discover'
                  ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              بحث واستيراد مجاني
            </button>
            <button
              type="button"
              onClick={() => {
                setModalTab('library');
                void refreshLibrary();
              }}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-bold ${
                modalTab === 'library'
                  ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              المكتبة المحلية المحفوظة ({libraryItems.length})
            </button>
            <button
              type="button"
              onClick={() => setModalTab('sources')}
              className={`rounded-md px-3 py-1.5 text-[11px] font-bold ${
                modalTab === 'sources'
                  ? 'border border-sky-500/40 bg-sky-500/15 text-sky-200'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              حالة المصادر المجانية والتراخيص
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-slate-400">ربط النموذج المختار بفئة:</span>
            <select
              value={targetUnit}
              onChange={(e) => setTargetUnit(e.target.value as AssetSlotId)}
              className="rounded border border-[#2f3f4e] bg-[#141c24] px-2 py-1 text-[11px] font-bold text-white"
            >
              {UNIT_OPTIONS.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Always-Visible Global Status Banner */}
        {actionStatus && (
          <div
            className={`mx-4 mt-2.5 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px] font-semibold ${
              actionStatus.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                : actionStatus.type === 'err'
                ? 'border-red-500/40 bg-red-950/60 text-red-200'
                : 'border-amber-500/40 bg-amber-950/50 text-amber-200'
            }`}
          >
            <span>{actionStatus.text}</span>
            {actionStatus.type === 'ok' && (
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-500"
              >
                إغلاق والعودة للمعركة
              </button>
            )}
          </div>
        )}

        {/* Body */}
        {modalTab === 'discover' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
            {/* Main Results Column */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
              {/* Quick Category Buttons */}
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {QUICK_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCategory(c.id);
                      if (
                        c.id === 'soldier' ||
                        c.id === 'tank' ||
                        c.id === 'apc' ||
                        c.id === 'jet' ||
                        c.id === 'heli' ||
                        c.id === 'artillery' ||
                        c.id === 'sam'
                      ) {
                        setTargetUnit(c.id === 'soldier' ? 'infantry' : c.id);
                      }
                      void runSearch({ cat: c.id, q: '' });
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      category === c.id
                        ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                        : 'border-[#273440] bg-[#141c24] text-slate-300 hover:bg-[#1c2732] hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              {/* Search Bar & Filters */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSearch();
                }}
                className="mb-2.5 flex flex-wrap items-center gap-2"
              >
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={queryText}
                    onChange={(e) => setQueryText(e.target.value)}
                    placeholder="ابحث بالعربية أو الإنجليزية (مثلاً: جندي، دبابة، apache، bunker)..."
                    className="w-full rounded-md border border-[#2c3b48] bg-[#121921] py-1.5 pl-3 pr-8 text-xs text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <select
                  value={sourceFilter}
                  onChange={(e) => {
                    const next = e.target.value as 'all' | 'mint' | 'polyhaven' | 'sketchfab';
                    setSourceFilter(next);
                    void runSearch({ src: next });
                  }}
                  className="rounded-md border border-[#2c3b48] bg-[#121921] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200"
                >
                  <option value="all">كل المصادر المجانية</option>
                  <option value="mint">Mint CC0 (استيراد مباشر)</option>
                  <option value="polyhaven">Poly Haven CC0 (استيراد مباشر)</option>
                  <option value="sketchfab">Sketchfab مجاني (تنزيل رسمي)</option>
                </select>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={commercialOnly}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setCommercialOnly(next);
                      void runSearch({ comm: next });
                    }}
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                  تجاري وموثّق فقط
                </label>
                <button
                  type="submit"
                  disabled={searching}
                  className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  بحث
                </button>
              </form>

              {searchError && (
                <div className="mb-2.5 rounded-md border border-red-500/40 bg-red-950/50 px-3 py-2 text-[11px] text-red-200">
                  {searchError}
                </div>
              )}

              {searchData && searchData.warnings.length > 0 && (
                <div className="mb-2.5 rounded-md border border-amber-500/30 bg-amber-950/30 px-3 py-1.5 text-[11px] text-amber-200">
                  {searchData.warnings.join(' · ')}
                </div>
              )}

              {/* Results Summary */}
              {searchData && !searching && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    النتائج الحقيقية الموثّقة: <strong className="text-white">{searchData.results.length}</strong>{' '}
                    · Mint CC0: {searchData.countsBySource.mint} · Poly Haven CC0:{' '}
                    {searchData.countsBySource.polyhaven} · Sketchfab:{' '}
                    {searchData.countsBySource.sketchfab}
                  </span>
                  <span className="font-mono text-[10px]">
                    Query: {searchData.expandedQuery}
                  </span>
                </div>
              )}

              {/* Search Results Grid */}
              {searching ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-xs text-slate-400">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
                  <span>جاري البحث الحي في المكتبات المجانية (Mint · Poly Haven · Sketchfab)...</span>
                </div>
              ) : searchData && searchData.results.length > 0 ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {searchData.results.map((asset) => {
                    const isSaved = libraryItems.some((l) => l.id === asset.id);
                    const isDirect =
                      asset.downloadMode === 'direct_glb' ||
                      asset.downloadMode === 'polyhaven_pack';
                    const isSelected = selectedAsset?.id === asset.id;

                    return (
                      <div
                        key={asset.id}
                        className={`flex flex-col justify-between overflow-hidden rounded-lg border bg-[#111820] ${
                          isSelected ? 'border-amber-400/70' : 'border-[#23303c]'
                        }`}
                      >
                        <div>
                          <div className="relative h-32 w-full overflow-hidden bg-[#090d11]">
                            {asset.thumbnailUrl ? (
                              <img
                                src={asset.thumbnailUrl}
                                alt={asset.name}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-500">
                                {asset.format}
                              </div>
                            )}
                            <span className="absolute right-1.5 top-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-100">
                              {asset.sourceLabelAr}
                            </span>
                            {isSaved && (
                              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-emerald-700/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                <CheckCircle2 className="h-3 w-3" />
                                محفوظ محلياً
                              </span>
                            )}
                          </div>

                          <div className="p-2.5">
                            <h3 className="line-clamp-1 text-xs font-bold text-white" title={asset.name}>
                              {asset.name}
                            </h3>
                            <div className="mt-1 space-y-0.5 text-[10px] text-slate-400">
                              <div className="flex items-center justify-between gap-1 font-mono tabular-nums">
                                <span>
                                  {asset.format} ·{' '}
                                  {asset.triangles
                                    ? `${asset.triangles.toLocaleString('en-US')} tri`
                                    : '—'}
                                </span>
                                <span>{formatBytes(asset.byteSize)}</span>
                              </div>
                              <div
                                className={`flex items-center gap-1 font-semibold ${
                                  asset.license.commercialAllowed
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                                }`}
                              >
                                <ShieldCheck className="h-3 w-3 shrink-0" />
                                <span className="truncate">{asset.license.label}</span>
                              </div>
                              <div className="truncate text-slate-500">
                                {asset.license.commercialAllowed
                                  ? asset.license.attributionRequired
                                    ? 'مجاني تجاري (مع إسناد المؤلف)'
                                    : 'مجاني تجاري بالكامل (بدون إسناد)'
                                  : 'غير تجاري أو يتطلب فحص الترخيص'}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 border-t border-[#1d2833] bg-[#0d1319] p-2">
                          <button
                            type="button"
                            onClick={() => void handlePreview(asset)}
                            className="flex items-center justify-center gap-1 rounded border border-[#2f3f4f] bg-[#16202a] px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-[#202e3c]"
                          >
                            <Eye className="h-3 w-3" />
                            معاينة 3D
                          </button>

                          {isDirect ? (
                            <button
                              type="button"
                              disabled={importingId === asset.id}
                              onClick={() => void handleImportAndApply(asset)}
                              className="flex flex-1 items-center justify-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                            >
                              {importingId === asset.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              {isSaved ? 'تطبيق للعبة' : 'أضف للعبة'}
                            </button>
                          ) : (
                            <a
                              href={asset.viewerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="flex flex-1 items-center justify-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/25"
                            >
                              <ExternalLink className="h-3 w-3" />
                              تنزيل مجاني رسمي
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-[#22303c] bg-[#10161d] p-6 text-center text-xs text-slate-400">
                  لم يُعثر على نتائج مطابقة. جرّب كلمة بحث أخرى أو غيّر الفئة أو عطّل فلتر المصدر.
                </div>
              )}

              {/* Honest Official Fab Free Assets Links */}
              {searchData && searchData.externalFreeLinks.length > 0 && (
                <div className="mt-3 rounded-lg border border-[#23303c] bg-[#10161d] p-2.5">
                  <div className="mb-1 text-[11px] font-bold text-slate-200">
                    مصادر مجانية رسمية تتطلب الاقتناء من الموقع (Fab Free Assets)
                  </div>
                  {searchData.externalFreeLinks.map((lnk) => (
                    <div
                      key={lnk.url}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="text-slate-400">{lnk.noteAr}</span>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={lnk.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-bold text-indigo-200 hover:bg-indigo-500/25"
                        >
                          <ExternalLink className="h-3 w-3" />
                          {lnk.labelAr}
                        </a>
                        <button
                          type="button"
                          onClick={() => localFileRef.current?.click()}
                          className="flex items-center gap-1 rounded border border-[#324352] bg-[#18232d] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-[#22303d]"
                        >
                          <FolderArchive className="h-3 w-3" />
                          استيراد الملف المنزّل
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right 3D Preview Inspector Column */}
            <aside className="flex w-full shrink-0 flex-col gap-2.5 border-t border-[#1f2933] bg-[#0e141a] p-3 lg:w-[340px] lg:border-r lg:border-t-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">المعاينة ثلاثية الأبعاد</span>
                {previewLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />}
              </div>

              <AssetPreview3D
                glbBuffer={previewBuffer}
                sketchfabEmbedUrl={previewEmbedUrl}
                label={previewTitle}
              />

              {importedLocalAsset ? (
                <div className="space-y-2.5 rounded-lg border border-emerald-500/40 bg-[#0f1a18] p-2.5 text-[11px]">
                  <div className="flex items-center gap-1.5 font-extrabold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="truncate">{importedLocalAsset.meta.name}</span>
                  </div>
                  <div className="space-y-1 text-slate-300">
                    <div>
                      <span className="text-slate-400">مطبّق حالياً على:</span>{' '}
                      <strong className="text-white">
                        {UNIT_OPTIONS.find((u) => u.id === importedLocalAsset.appliedSlot)?.label ??
                          importedLocalAsset.appliedSlot}
                      </strong>
                    </div>
                    <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {importedLocalAsset.meta.triangles.toLocaleString('en-US')} tri ·{' '}
                      {formatBytes(importedLocalAsset.meta.byteSize)} ·{' '}
                      {importedLocalAsset.meta.hasPbrMaps ? 'PBR' : 'Color'}
                    </div>
                    <div className={importedLocalAsset.syncOk ? 'text-emerald-300' : 'text-amber-300'}>
                      {importedLocalAsset.syncOk
                        ? 'محفوظ في ملفات المشروع وجاهز للرفع إلى GitHub.'
                        : `محفوظ محلياً فقط (${importedLocalAsset.syncError || 'تحقق من الحجم'}).`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleBindFromLibrary(importedLocalAsset.meta, targetUnit)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    <Download className="h-4 w-4" />
                    {targetUnit === importedLocalAsset.appliedSlot
                      ? `إعادة تطبيق وحفظ على (${UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label})`
                      : `نقل وتطبيق على (${UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label})`}
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/50 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-900/60"
                  >
                    تم — العودة للمعركة
                  </button>
                </div>
              ) : selectedAsset ? (
                <div className="space-y-2 rounded-lg border border-[#22303c] bg-[#111820] p-2.5 text-[11px]">
                  <div className="font-bold text-white">{selectedAsset.name}</div>
                  <div className="space-y-1 text-slate-300">
                    <div>
                      <span className="text-slate-500">المصدر:</span> {selectedAsset.sourceLabelAr}
                    </div>
                    <div>
                      <span className="text-slate-500">المصمّم:</span> {selectedAsset.author}
                    </div>
                    <div>
                      <span className="text-slate-500">الترخيص:</span>{' '}
                      <strong
                        className={
                          selectedAsset.license.commercialAllowed
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }
                      >
                        {selectedAsset.license.label}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">الاستخدام التجاري:</span>{' '}
                      {selectedAsset.license.commercialAllowed ? 'مسموح' : 'غير مسموح / تحقّق يدوياً'}
                    </div>
                    <div>
                      <span className="text-slate-500">التفاصيل:</span>{' '}
                      {selectedAsset.triangles
                        ? `${selectedAsset.triangles.toLocaleString('en-US')} مثلث`
                        : '—'}{' '}
                      · {selectedAsset.format}
                      {selectedAsset.animationCount
                        ? ` · ${selectedAsset.animationCount} حركة`
                        : ''}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {selectedAsset.license.attributionText}
                    </div>
                  </div>

                  {selectedAsset.downloadMode === 'direct_glb' ||
                  selectedAsset.downloadMode === 'polyhaven_pack' ? (
                    <button
                      type="button"
                      disabled={importingId === selectedAsset.id}
                      onClick={() => void handleImportAndApply(selectedAsset)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {importingId === selectedAsset.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      إضافة للمكتبة وربطه بـ ({UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label})
                    </button>
                  ) : (
                    <div className="space-y-1.5">
                      <a
                        href={selectedAsset.viewerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 py-2 text-xs font-bold text-white hover:bg-sky-500"
                      >
                        <ExternalLink className="h-4 w-4" />
                        فتح صفحة التنزيل المجاني على Sketchfab
                      </a>
                      <p className="text-[10px] leading-relaxed text-slate-400">
                        يتطلب Sketchfab تسجيل دخول مجاني لتنزيل حزمة glTF (.zip) التزاماً بشروط المنصة. بعد التنزيل اضغط زر الاستيراد أدناه ليتم تحويلها إلى GLB وحفظها محلياً:
                      </p>
                      <button
                        type="button"
                        onClick={() => localFileRef.current?.click()}
                        className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#324352] bg-[#18232d] py-1.5 text-[11px] font-bold text-white hover:bg-[#22303d]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        استيراد ملف .zip / .glb المنزّل
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-[#1f2933] bg-[#10161d] p-3 text-[11px] text-slate-400">
                  اضغط على «معاينة 3D» في أي نتيجة لفحص النموذج والترخيص وتفاصيل المثلثات قبل إضافته للعبة.
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Tab 2: Local Persistent Library (IndexedDB) */}
        {modalTab === 'library' && (
          <div className="flex-1 overflow-y-auto p-4">
            {libraryItems.length === 0 ? (
              <div className="rounded-lg border border-[#22303c] bg-[#10161d] p-8 text-center text-xs text-slate-400">
                المكتبة المحلية فارغة حالياً. ابحث عن أصول مجانية (Mint CC0 / Poly Haven CC0) وأضفها لتُحفظ هنا بشكل دائم بدون إعادة تنزيل.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {libraryItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-lg border border-[#24323f] bg-[#111820] p-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-white">{item.name}</div>
                      <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {item.triangles.toLocaleString('en-US')} tri · {formatBytes(item.byteSize)} ·{' '}
                        {item.hasPbrMaps ? 'PBR' : 'Color'}
                      </div>
                      <div className="text-[10px] text-emerald-300">{item.licenseLabel}</div>
                      <div className="text-[10px] text-slate-500">{item.attributionText}</div>
                    </div>
                    <div className="mt-3 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleBindFromLibrary(item, targetUnit)}
                        className="flex-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                      >
                        تطبيق على ({UNIT_OPTIONS.find((u) => u.id === targetUnit)?.label})
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFromLibrary(item.id)}
                        className="rounded border border-red-500/40 bg-red-950/40 p-1.5 text-red-300 hover:bg-red-900/50"
                        title="حذف من المكتبة المحلية"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Honest Free Sources Status */}
        {modalTab === 'sources' && (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-200">
              تأكيد: لا يحتوي هذا المشروع على أي واجهة API مدفوعة أو اشتراكات أو نظام Credits أو توليد نماذج مدفوع. جميع المصادر المدمجة مجانية 100% وتحترم شروط التراخيص.
            </div>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {sources.map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg border border-[#24323f] bg-[#111820] p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{s.nameAr}</span>
                    <span className="font-mono text-[10px] text-emerald-300">
                      {s.apiStatus === 'live_auto_import'
                        ? 'بحث واستيراد مباشر'
                        : s.apiStatus === 'live_search_only'
                        ? 'بحث حي + تنزيل رسمي'
                        : 'روابط مجانية رسمية'}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-300">{s.downloadModeAr}</div>
                  <div className="mt-1 text-[10px] text-slate-400">{s.licenseSummaryAr}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
