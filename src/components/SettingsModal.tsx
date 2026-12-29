import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Plug, PlugZap, RotateCcw, Send, X } from 'lucide-react';
import {
  AdapterMode,
  ConnectionStatus,
  GameSettings,
  LayoutMode,
  LightingMode,
  MAP_CATALOG,
  MAP_ORDER,
  MapId,
  Team,
  UNIT_SPECS,
  UnitType,
} from '../game/types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: GameSettings;
  onChangeSettings: (next: GameSettings) => void;
  connectionStatus: ConnectionStatus;
  connectionDetail: string;
  bridgeLogs: string[];
  onConnect: (url: string) => void;
  onDisconnect: () => void;
  onTestJson: (jsonText: string) => { ok: boolean; summary: string };
  onResetWins: () => void;
}

type ModalTab = 'bridge' | 'gifts' | 'game' | 'guide';

const SAMPLE_TIKFINITY_GIFT = JSON.stringify(
  {
    event: 'gift',
    data: {
      uniqueId: 'ahmad_live',
      nickname: 'أحمد',
      giftName: 'Galaxy',
      diamondCount: 100,
      repeatCount: 1,
      repeatEnd: true,
    },
  },
  null,
  2
);

const SAMPLE_CUSTOM_JSON = JSON.stringify(
  { team: 'blue', unit: 'artillery', count: 1, sender: 'خالد' },
  null,
  2
);

const SAMPLE_TIKFINITY_CHAT = JSON.stringify(
  {
    event: 'chat',
    data: { uniqueId: 'sara_99', nickname: 'سارة', comment: 'صحراء' },
  },
  null,
  2
);

export function SettingsModal({
  open,
  onClose,
  settings,
  onChangeSettings,
  connectionStatus,
  connectionDetail,
  bridgeLogs,
  onConnect,
  onDisconnect,
  onTestJson,
  onResetWins,
}: SettingsModalProps) {
  const [tab, setTab] = useState<ModalTab>('bridge');
  const [jsonInput, setJsonInput] = useState(SAMPLE_TIKFINITY_GIFT);
  const [testResult, setTestResult] = useState<{ ok: boolean; summary: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const update = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onChangeSettings({ ...settings, [key]: value });
  };

  const updateRule = (
    unit: UnitType,
    patch: Partial<{ minCoins: number; customGiftNames: string; forceTeam: 'auto' | Team }>
  ) => {
    const nextRules = settings.giftRules.map((r) => (r.unit === unit ? { ...r, ...patch } : r));
    update('giftRules', nextRules);
  };

  const handleRunTestJson = () => {
    const res = onTestJson(jsonInput);
    setTestResult(res);
  };

  const handleCopyGuide = async () => {
    const text = `خطوات تشغيل خط النار على TikTok LIVE:
1. افتح TikFinity Desktop ووصّله بحسابك المباشر (المنفذ المحلي 21213).
2. افتح اللعبة في نافذة متصفح مستقلة واضبط العرض على 16:9 ثم اضغط H لوضع البث النظيف.
3. في TikTok LIVE Studio اختر مشهداً عمودياً 9:16 ثم أضف Window Capture لنافذة اللعبة في الأعلى.
4. أضف Desktop Audio لتصل أصوات القتال والانفجارات والموسيقى للبث.
5. ضع تعليمات الفريقين أسفل الساحة وفوق منطقة التعليقات: (1 للأحمر / 2 للأزرق / أو صحراء / مدينة / ثلج).`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const statusLabel =
    connectionStatus === 'connected'
      ? 'متصل'
      : connectionStatus === 'connecting'
      ? 'جاري الاتصال...'
      : connectionStatus === 'error'
      ? 'خطأ اتصال'
      : 'غير متصل';

  const statusTone =
    connectionStatus === 'connected'
      ? 'text-emerald-400'
      : connectionStatus === 'connecting'
      ? 'text-amber-400'
      : connectionStatus === 'error'
      ? 'text-red-400'
      : 'text-slate-400';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="إعدادات الجسر واللعبة"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#2a353d] bg-[#141a1e] text-[#e6edf2] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#222c33] px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-white">إعدادات البث وربط TikTok LIVE</h2>
            <p className="text-xs text-slate-400">جميع التعديلات تُحفظ تلقائياً في المتصفح</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2a353d] text-slate-300 transition-colors hover:bg-[#1f2930] hover:text-white"
            aria-label="إغلاق"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-[#222c33] bg-[#101518] px-4 py-2">
          {(
            [
              { id: 'bridge', label: 'ربط WebSocket' },
              { id: 'gifts', label: 'الهدايا والفرق' },
              { id: 'game', label: 'الخرائط والصوت' },
              { id: 'guide', label: 'دليل أول بث' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-[#253038] text-white'
                  : 'text-slate-400 hover:bg-[#1a2228] hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {tab === 'bridge' && (
            <div className="space-y-5">
              <div className="space-y-3 rounded-lg border border-[#222c33] bg-[#101518] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-200">حالة الجسر المحلي</span>
                  <span className={`font-semibold ${statusTone}`}>
                    {statusLabel}
                    <span className="mx-2 text-slate-600">·</span>
                    <span className="font-normal text-slate-400">{connectionDetail}</span>
                  </span>
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="text"
                    dir="ltr"
                    value={settings.wsUrl}
                    onChange={(e) => update('wsUrl', e.target.value)}
                    placeholder="ws://127.0.0.1:21213/"
                    className="flex-1 rounded-lg border border-[#2a353d] bg-[#182026] px-3 py-2 font-mono text-xs text-white focus:border-[#3b82f6] focus:outline-none"
                  />
                  {connectionStatus === 'connected' ? (
                    <button
                      type="button"
                      onClick={onDisconnect}
                      className="flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-red-500/40 bg-red-600/15 px-4 py-2 text-xs font-semibold text-red-300 transition-colors hover:bg-red-600/25"
                    >
                      <Plug className="h-3.5 w-3.5" />
                      قطع الاتصال
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConnect(settings.wsUrl)}
                      className="flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
                    >
                      <PlugZap className="h-3.5 w-3.5" />
                      اتصال بالجسر
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span className="text-slate-400">نمط المحوّل:</span>
                  {(
                    [
                      { id: 'auto', label: 'تلقائي (الاثنين معاً)' },
                      { id: 'tikfinity', label: 'TikFinity الرسمي' },
                      { id: 'custom', label: 'JSON مبسّط' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => update('adapterMode', m.id as AdapterMode)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        settings.adapterMode === m.id
                          ? 'bg-[#2a3740] text-white'
                          : 'bg-[#171f24] text-slate-400 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <p className="text-xs leading-relaxed text-slate-400">
                  يسحب المحوّل تلقائياً أسماء وصور حسابات الداعمين (<span className="font-mono text-slate-300">profilePictureUrl</span>) من TikFinity ويفهم أوامر الشات لتبديل الخرائط (<span className="text-slate-200">صحراء / مدينة / ثلج / وادي</span>).
                </p>
              </div>

              <div className="space-y-3 rounded-lg border border-[#222c33] bg-[#101518] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white">مختبر اختبار رسائل JSON</h3>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setJsonInput(SAMPLE_TIKFINITY_GIFT)}
                      className="rounded border border-[#2a353d] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1e272e]"
                    >
                      هدية TikFinity
                    </button>
                    <button
                      type="button"
                      onClick={() => setJsonInput(SAMPLE_TIKFINITY_CHAT)}
                      className="rounded border border-[#2a353d] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1e272e]"
                    >
                      تعليق تغيير خريطة
                    </button>
                    <button
                      type="button"
                      onClick={() => setJsonInput(SAMPLE_CUSTOM_JSON)}
                      className="rounded border border-[#2a353d] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1e272e]"
                    >
                      صيغة مبسّطة
                    </button>
                  </div>
                </div>
                <textarea
                  dir="ltr"
                  rows={6}
                  value={jsonInput}
                  onChange={(e) => setJsonInput(e.target.value)}
                  className="w-full rounded-lg border border-[#2a353d] bg-[#182026] p-3 font-mono text-xs text-slate-100 focus:border-[#3b82f6] focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleRunTestJson}
                    className="flex items-center gap-1.5 rounded-lg bg-[#dc2626] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#b91c1c]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    حقن الرسالة في المعركة
                  </button>
                  {testResult && (
                    <span
                      className={`text-xs font-semibold ${
                        testResult.ok ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {testResult.summary}
                    </span>
                  )}
                </div>
              </div>

              {bridgeLogs.length > 0 && (
                <div className="space-y-1.5 rounded-lg border border-[#222c33] bg-[#0e1316] p-3">
                  <div className="text-xs font-semibold text-slate-400">سجل الاتصال الأخير</div>
                  <div className="max-h-28 space-y-1 overflow-y-auto font-mono text-[11px] text-slate-300">
                    {bridgeLogs.map((line, idx) => (
                      <div key={`${line}-${idx}`} className="border-b border-[#1c242a] pb-1 last:border-0">
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'gifts' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2 rounded-lg border border-red-900/40 bg-[#101518] p-3.5">
                  <label className="block text-xs font-bold text-red-400">اسم الفريق الأحمر (يسار)</label>
                  <input
                    type="text"
                    value={settings.redTeamName}
                    onChange={(e) => update('redTeamName', e.target.value)}
                    className="w-full rounded-md border border-[#2a353d] bg-[#182026] px-3 py-1.5 text-xs text-white focus:border-red-500 focus:outline-none"
                  />
                  <label className="block pt-1 text-[11px] text-slate-400">كلمات الانضمام بالتعليق</label>
                  <input
                    type="text"
                    value={settings.redKeywords}
                    onChange={(e) => update('redKeywords', e.target.value)}
                    className="w-full rounded-md border border-[#2a353d] bg-[#182026] px-3 py-1.5 text-xs text-slate-200 focus:border-red-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-2 rounded-lg border border-blue-900/40 bg-[#101518] p-3.5">
                  <label className="block text-xs font-bold text-blue-400">اسم الفريق الأزرق (يمين)</label>
                  <input
                    type="text"
                    value={settings.blueTeamName}
                    onChange={(e) => update('blueTeamName', e.target.value)}
                    className="w-full rounded-md border border-[#2a353d] bg-[#182026] px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                  />
                  <label className="block pt-1 text-[11px] text-slate-400">كلمات الانضمام بالتعليق</label>
                  <input
                    type="text"
                    value={settings.blueKeywords}
                    onChange={(e) => update('blueKeywords', e.target.value)}
                    className="w-full rounded-md border border-[#2a353d] bg-[#182026] px-3 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#222c33] bg-[#101518] p-3.5">
                <div>
                  <div className="text-xs font-bold text-white">عدد اللايكات لإنزال فصيل مشاة</div>
                  <div className="text-[11px] text-slate-400">تُجمع لايكات كل مشاهد وتُرسل تلقائياً لفريقه</div>
                </div>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={settings.likesPerSquad}
                  onChange={(e) => update('likesPerSquad', Math.max(5, Number(e.target.value) || 20))}
                  className="w-24 rounded-md border border-[#2a353d] bg-[#182026] px-3 py-1.5 text-center font-mono text-xs text-white tabular-nums"
                />
              </div>

              <div className="overflow-hidden rounded-lg border border-[#222c33]">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#101518] text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">الوحدة</th>
                      <th className="px-3 py-2.5 font-semibold">أقل عملات</th>
                      <th className="px-3 py-2.5 font-semibold">أسماء هدايا مخصصة</th>
                      <th className="px-3 py-2.5 font-semibold">الفريق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1f2930] bg-[#141b20]">
                    {settings.giftRules.map((rule) => {
                      const spec = UNIT_SPECS[rule.unit];
                      return (
                        <tr key={rule.unit}>
                          <td className="px-3 py-2 font-semibold text-white">
                            {spec.labelAr}
                            <span className="mr-1.5 text-[10px] font-normal text-slate-400">
                              ({spec.tierLabel})
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={1}
                              max={50000}
                              value={rule.minCoins}
                              onChange={(e) =>
                                updateRule(rule.unit, {
                                  minCoins: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-20 rounded border border-[#2a353d] bg-[#0f1418] px-2 py-1 text-center font-mono text-xs text-white tabular-nums"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              dir="ltr"
                              value={rule.customGiftNames}
                              onChange={(e) => updateRule(rule.unit, { customGiftNames: e.target.value })}
                              className="w-full min-w-[140px] rounded border border-[#2a353d] bg-[#0f1418] px-2 py-1 font-mono text-[11px] text-slate-200"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={rule.forceTeam ?? 'auto'}
                              onChange={(e) =>
                                updateRule(rule.unit, { forceTeam: e.target.value as 'auto' | Team })
                              }
                              className="rounded border border-[#2a353d] bg-[#0f1418] px-2 py-1 text-xs text-slate-200"
                            >
                              <option value="auto">فريق المشاهد</option>
                              <option value="red">الأحمر دائماً</option>
                              <option value="blue">الأزرق دائماً</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'game' && (
            <div className="space-y-4">
              {/* Maps & Day/Night */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[#222c33] bg-[#101518] p-4">
                  <div className="mb-2 text-xs font-bold text-white">الخريطة النشطة</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {MAP_ORDER.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => update('mapId', id as MapId)}
                        className={`rounded-md px-2.5 py-2 text-xs font-semibold transition-colors ${
                          settings.mapId === id
                            ? 'bg-[#2563eb] text-white'
                            : 'bg-[#1a2228] text-slate-300 hover:bg-[#232d35]'
                        }`}
                      >
                        {MAP_CATALOG[id].labelAr}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 rounded-lg border border-[#222c33] bg-[#101518] p-4">
                  <div>
                    <div className="mb-2 text-xs font-bold text-white">إضاءة المعركة</div>
                    <div className="flex gap-1.5">
                      {(
                        [
                          { id: 'day', label: 'نهار واقعي' },
                          { id: 'night', label: 'معركة ليلية (كشافات)' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => update('lightingMode', m.id as LightingMode)}
                          className={`flex-1 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors ${
                            settings.lightingMode === m.id
                              ? 'bg-amber-500 text-black'
                              : 'bg-[#1a2228] text-slate-300 hover:bg-[#232d35]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-xs font-bold text-white">وضع عرض الشاشة</div>
                    <div className="flex gap-1.5">
                      {(
                        [
                          { id: '16:9', label: '16:9 كامل' },
                          { id: '9:16', label: '9:16 إطار بث' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => update('layoutMode', m.id as LayoutMode)}
                          className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            settings.layoutMode === m.id
                              ? 'bg-[#2563eb] text-white'
                              : 'bg-[#1a2228] text-slate-300 hover:bg-[#232d35]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Independent Audio Controls (SFX + Ambient Music) */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[#222c33] bg-[#101518] p-4">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-bold text-white">مؤثرات القتال (SFX)</span>
                    <span className="font-mono text-slate-300 tabular-nums">
                      {settings.muted ? 'مكتوم' : `${Math.round(settings.volume * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.volume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      onChangeSettings({ ...settings, volume: val, muted: val <= 0.01 });
                    }}
                    className="w-full accent-[#2563eb]"
                  />
                </div>

                <div className="rounded-lg border border-[#222c33] bg-[#101518] p-4">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-bold text-white">موسيقى التوتر الحربية</span>
                    <span className="font-mono text-slate-300 tabular-nums">
                      {settings.musicMuted ? 'مكتومة' : `${Math.round(settings.musicVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.musicVolume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      onChangeSettings({ ...settings, musicVolume: val, musicMuted: val <= 0.01 });
                    }}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#222c33] bg-[#101518] p-3.5 text-xs">
                  <div>
                    <div className="font-bold text-white">تبديل الخرائط تلقائياً</div>
                    <div className="text-[11px] text-slate-400">خريطة جديدة مع كل جولة</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.rotateMaps}
                    onChange={(e) => update('rotateMaps', e.target.checked)}
                    className="h-4 w-4 accent-[#2563eb]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#222c33] bg-[#101518] p-3.5 text-xs">
                  <div>
                    <div className="font-bold text-white">دوريات قتال تلقائية</div>
                    <div className="text-[11px] text-slate-400">تبقي البث مشتعلاً قبل الهدايا</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoSkirmish}
                    onChange={(e) => update('autoSkirmish', e.target.checked)}
                    className="h-4 w-4 accent-[#dc2626]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#222c33] bg-[#101518] p-3.5 text-xs">
                  <div>
                    <div className="font-bold text-white">دفاع الطوارئ (&lt;30%)</div>
                    <div className="text-[11px] text-slate-400">مدفعية إنقاذ عند ضعف القاعدة</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.desperateDefense}
                    onChange={(e) => update('desperateDefense', e.target.checked)}
                    className="h-4 w-4 accent-[#f59e0b]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#222c33] bg-[#101518] p-3.5 text-xs">
                  <div>
                    <div className="font-bold text-white">إظهار أسماء الداعمين</div>
                    <div className="text-[11px] text-slate-400">فوق الوحدات المنزلة</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showSenderNames}
                    onChange={(e) => update('showSenderNames', e.target.checked)}
                    className="h-4 w-4 accent-[#2563eb]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#222c33] bg-[#101518] p-3.5 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">سقف الوحدات:</span>
                    <input
                      type="number"
                      min={60}
                      max={280}
                      value={settings.maxActiveUnits}
                      onChange={(e) =>
                        update(
                          'maxActiveUnits',
                          Math.max(60, Math.min(280, Number(e.target.value) || 190))
                        )
                      }
                      className="w-16 rounded border border-[#2a353d] bg-[#182026] px-2 py-1 text-center font-mono text-xs text-white tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">العدّاد بين الجولات:</span>
                    <input
                      type="number"
                      min={4}
                      max={25}
                      value={settings.roundRestartSeconds}
                      onChange={(e) =>
                        update(
                          'roundRestartSeconds',
                          Math.max(4, Math.min(25, Number(e.target.value) || 8))
                        )
                      }
                      className="w-14 rounded border border-[#2a353d] bg-[#182026] px-2 py-1 text-center font-mono text-xs text-white tabular-nums"
                    />
                    <span className="text-slate-400">ث</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onResetWins}
                  className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-600/10 px-3 py-1.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-600/20"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  تصفير الانتصارات
                </button>
              </div>
            </div>
          )}

          {tab === 'guide' && (
            <div className="space-y-4 text-sm leading-relaxed text-slate-300">
              <div className="rounded-lg border border-[#222c33] bg-[#101518] p-4">
                <h3 className="mb-3 font-bold text-white">خطوات تشغيل أول بث مباشر (A إلى Z)</h3>
                <ol className="list-decimal space-y-2.5 pr-5 text-xs leading-6 text-slate-300">
                  <li>
                    <strong className="text-white">ثبّت برنامجين مجانيين على الكمبيوتر:</strong>{' '}
                    TikTok LIVE Studio و TikFinity Desktop.
                  </li>
                  <li>
                    <strong className="text-white">افتح TikFinity ووصّله بحسابك:</strong> تأكد من تشغيل
                    WebSocket المحلي على المنفذ <span className="font-mono text-amber-300">21213</span>.
                  </li>
                  <li>
                    <strong className="text-white">اختبر كل شيء قبل البث:</strong> اضغط زر{' '}
                    <span className="font-semibold text-emerald-300">محاكاة لايف حقيقي</span> لترى
                    الهدايا والتعليقات والمعركة الليلية والغارات الجوية.
                  </li>
                  <li>
                    <strong className="text-white">في TikTok LIVE Studio:</strong> أنشئ مشهداً عمودياً
                    9:16، ثم أضف <span className="font-semibold text-white">Window Capture</span> لنافذة
                    اللعبة بالأعلى مع تفعيل <span className="font-semibold text-white">Desktop Audio</span>.
                  </li>
                  <li>
                    <strong className="text-white">شغّل وضع البث النظيف (H):</strong> لإخفاء أزرار
                    التحكم بالكامل أمام المشاهدين.
                  </li>
                </ol>
              </div>

              <button
                type="button"
                onClick={handleCopyGuide}
                className="flex items-center gap-2 rounded-lg bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'تم نسخ الدليل!' : 'نسخ دليل التشغيل السريع'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
