import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type {
  AssetCategoryFilter,
  AssetLicenseInfo,
  AssetSourceStatus,
  DiscoveredAsset,
  DiscoverySearchResponse,
  ExternalFreeSourceLink,
  PolyHavenGltfPackResponse,
} from './src/engine/assets/discoveryTypes';
import type { UnitType } from './src/game/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const USER_AGENT = 'KhatNarMilitaryGame/1.0 (Free CC0 Asset Discovery)';
const MAX_DOWNLOAD_BYTES = 45 * 1024 * 1024; // 45 MB safety limit
const CATALOG_TTL_MS = 60 * 60 * 1000; // 1 hour
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const ALLOWED_PROXY_HOSTS = new Set([
  'cdn.mint.gg',
  'raw.githubusercontent.com',
  'dl.polyhaven.org',
  'cdn.polyhaven.com',
]);

interface MintCatalogItem {
  slug: string;
  name: string;
  category: string;
  categoryName?: string;
  style?: string;
  glbUrl: string;
  glbBytes?: number;
  triangles?: number;
  meshes?: number;
  materials?: number;
  textures?: number;
  description?: string;
  url: string;
  imageUrl?: string;
  frontImageUrl?: string;
}

interface PolyHavenModelEntry {
  name: string;
  categories?: string[];
  tags?: string[];
  authors?: Record<string, string>;
  polycount?: number;
  description?: string;
  max_resolution?: [number, number];
}

interface SketchfabResultItem {
  uid: string;
  name: string;
  description?: string;
  viewerUrl?: string;
  embedUrl?: string;
  faceCount?: number;
  animationCount?: number;
  isDownloadable?: boolean;
  isAgeRestricted?: boolean;
  likeCount?: number;
  viewCount?: number;
  user?: { displayName?: string; username?: string };
  thumbnails?: { images?: { url: string; width: number }[] };
  license?: { uid?: string; label?: string; slug?: string };
  tags?: { name: string }[];
  categories?: { name: string }[];
}

// In-memory zero-cost caches
let mintCache: { fetchedAt: number; items: MintCatalogItem[] } | null = null;
let polyHavenCache: { fetchedAt: number; items: [string, PolyHavenModelEntry][] } | null = null;
const sketchfabSearchCache = new Map<string, { fetchedAt: number; items: SketchfabResultItem[] }>();

// Curated Mint animated CC0 characters (verified from github.com/mintdotgg/free-animated-3d-characters)
const MINT_ANIMATED_SOLDIERS: DiscoveredAsset[] = [
  {
    id: 'mint-anim-low-poly-soldier',
    source: 'mint',
    sourceLabelAr: 'Mint CC0 (متحرك)',
    name: 'Low-Poly Soldier (Rigged + 20 Animations)',
    description: 'CC0 public-domain soldier character GLB with skeleton and 20 embedded animations from mintdotgg/free-animated-3d-characters.',
    author: 'Mint (mint.gg)',
    category: 'characters',
    format: 'GLB',
    thumbnailUrl: 'https://raw.githubusercontent.com/mintdotgg/free-animated-3d-characters/main/card.jpg',
    viewerUrl: 'https://github.com/mintdotgg/free-animated-3d-characters',
    directGlbUrl:
      'https://raw.githubusercontent.com/mintdotgg/free-animated-3d-characters/main/characters/low-poly-soldier.glb',
    downloadMode: 'direct_glb',
    triangles: 4800,
    byteSize: 1840104,
    hasPbrMaps: true,
    animationCount: 20,
    style: 'low-poly',
    license: {
      label: 'CC0 1.0 Public Domain',
      slug: 'cc0',
      commercialAllowed: true,
      attributionRequired: false,
      attributionText: 'Public Domain (CC0 1.0) — Mint Animated Characters',
      verifiedFromApi: true,
    },
    relevanceScore: 140,
    suggestedUnitType: 'infantry',
  },
];

// Deterministic Arabic/English -> military query expansion (ZERO paid LLM calls!)
const CATEGORY_CONFIG: Record<
  AssetCategoryFilter,
  {
    labelAr: string;
    englishQuery: string;
    fabQuery: string;
    includeRegex: RegExp;
    excludeRegex?: RegExp;
    polyHavenRegex?: RegExp;
    suggestedUnitType?: UnitType;
  }
> = {
  all: {
    labelAr: 'الكل',
    englishQuery: 'military',
    fabQuery: 'military low poly game ready',
    includeRegex: /\b(soldier|trooper|infantry|commando|tank|armored|apc|helicopter|gunship|fighter jet|warplane|bomber|artillery|howitzer|missile|rocket launcher|cannon|bunker|watchtower|radar|barracks|military|hangar|warehouse|barricade)\b/i,
    excludeRegex: /\b(mortar and pestle|water tank|propane tank|fish tank|septic tank|toilet|urinal|toy|cartoon|baby|chibi|christmas|halloween|salad|kitchen|dog|cat)\b/i,
    polyHavenRegex: /\b(barrel|crate|rock|boulder|concrete|barrier|pallet|wall|debris|metal|box|generator|wood)\b/i,
  },
  soldier: {
    labelAr: 'جنود ومشاة',
    englishQuery: 'military soldier tactical',
    fabQuery: 'military soldier tactical rigged',
    includeRegex: /\b(soldier|infantry|trooper|commando|marine|rifleman|tactical|swat|army|warrior|officer|sniper|guard|helmet|combat)\b/i,
    excludeRegex: /\b(submarine|boat|ship|helicopter|plane|coast guard cutter|toy|cartoon|chibi|christmas|nutcracker|chess|lego|statue|doll|penguin|dog|cat|rabbit|duck|penguin)\b/i,
    polyHavenRegex: /\b(helmet|boot|crate|ammo|barrel)\b/i,
    suggestedUnitType: 'infantry',
  },
  tank: {
    labelAr: 'دبابات قتالية',
    englishQuery: 'battle tank military',
    fabQuery: 'main battle tank military',
    includeRegex: /\b(battle tank|army tank|military tank|mbt|abrams|panzer|sherman|t-72|t-90|leopard|armored vehicle|armored|tank)\b/i,
    excludeRegex: /\b(water tank|propane tank|fuel tank|fish tank|gas tank|septic tank|oxygen tank|scuba|aquarium|tank top|tanker plane|tanker truck|toy|cartoon|coffee|blender|kitchen)\b/i,
    polyHavenRegex: /\b(barrel|crate|barrier|concrete)\b/i,
    suggestedUnitType: 'tank',
  },
  apc: {
    labelAr: 'مدرعات وناقلات',
    englishQuery: 'armored personnel carrier ifv military vehicle',
    fabQuery: 'armored personnel carrier IFV military vehicle',
    includeRegex: /\b(armored personnel|apc|ifv|humvee|armored car|armored suv|armored van|armored truck|military truck|military vehicle|bradley|stryker|btr)\b/i,
    excludeRegex: /\b(toy|cartoon|school bus|ice cream|food truck|ambulance|fire truck)\b/i,
    suggestedUnitType: 'apc',
  },
  jet: {
    labelAr: 'طائرات نفاثة ومقاتلات',
    englishQuery: 'fighter jet',
    fabQuery: 'fighter jet military aircraft',
    includeRegex: /\b(fighter jet|stealth fighter|fighter aircraft|warplane|bomber|f-16|f-22|f-35|su-27|mig|aerial refueling|surveillance plane|military jet|military drone|jet)\b/i,
    excludeRegex: /\b(jet bridge|jet ski|private jet|toy|cartoon|passenger|airliner|paper|spraying|agricultural|cinewhoop|fpv)\b/i,
    suggestedUnitType: 'jet',
  },
  heli: {
    labelAr: 'مروحيات هجومية',
    englishQuery: 'attack helicopter',
    fabQuery: 'attack helicopter apache military',
    includeRegex: /\b(attack helicopter|military helicopter|apache|gunship|chinook|black hawk|cobra|helicopter|chopper)\b/i,
    excludeRegex: /\b(toy|cartoon|news|executive|police|ambulance|coaster|drone)\b/i,
    suggestedUnitType: 'heli',
  },
  artillery: {
    labelAr: 'مدفعية وراجمات',
    englishQuery: 'artillery howitzer',
    fabQuery: 'artillery howitzer mlrs rocket launcher',
    includeRegex: /\b(artillery|howitzer|mlrs|rocket launcher|missile launcher|cannon|turret|field gun|mortar launcher|crawler transporter)\b/i,
    excludeRegex: /\b(pestle|kitchen|granite mortar|wooden mortar|marble|space shuttle|apollo|retro cartoon|pirate|toy)\b/i,
    suggestedUnitType: 'artillery',
  },
  sam: {
    labelAr: 'دفاع جوي وصواريخ',
    englishQuery: 'anti aircraft missile',
    fabQuery: 'anti air missile defense sam radar',
    includeRegex: /\b(sam|anti-air|anti aircraft|missile|radar|patriot|air defense|aa gun|turret|interceptor)\b/i,
    excludeRegex: /\b(space shuttle|saturn|toy|cartoon|firework)\b/i,
    suggestedUnitType: 'sam',
  },
  building: {
    labelAr: 'مبانٍ وتحصينات وقواعد',
    englishQuery: 'military bunker',
    fabQuery: 'military base bunker barracks watchtower',
    includeRegex: /\b(bunker|watchtower|barracks|hangar|warehouse|fort|fortress|radar tower|guard tower|checkpoint|barricade|sandbag|outpost|military base|command|wall|shelter)\b/i,
    excludeRegex: /\b(toilet|urinal|cross|lamp|clock|mirror|bath|kitchen|bedroom|castle toy|cartoon|christmas|halloween|dollhouse)\b/i,
    polyHavenRegex: /\b(barrel|crate|concrete|barrier|rock|boulder|pallet|wall|debris|sand|stone|brick|wood)\b/i,
  },
};

const ARABIC_KEYWORD_MAP: [RegExp, string][] = [
  [/جنود|جندي|مشاة|مقاتل|عسكري/g, 'soldier'],
  [/دبابات|دبابة/g, 'tank'],
  [/مدرعات|مدرعة|ناقلة/g, 'armored vehicle'],
  [/طائرات|طائرة|مقاتلة|نفاثة/g, 'fighter jet'],
  [/مروحيات|مروحية|هليكوبتر/g, 'attack helicopter'],
  [/مدفعية|مدفع|راجمة|هاون/g, 'artillery'],
  [/دفاع جوي|صواريخ|صاروخ|رادار/g, 'missile defense radar'],
  [/مباني|مبنى|قاعدة|ملجأ|برج|ثكنة|مستودع|تحصين/g, 'military bunker base'],
  [/أر بي جي|مضاد دروع|rpg/gi, 'rpg rocket launcher soldier'],
];

function translateArabicQuery(raw: string, category: AssetCategoryFilter): string {
  const trimmed = raw.trim();
  if (!trimmed) return CATEGORY_CONFIG[category].englishQuery;
  let translated = trimmed;
  let matchedArabic = false;
  for (const [re, en] of ARABIC_KEYWORD_MAP) {
    if (re.test(translated)) {
      translated = translated.replace(re, ` ${en} `);
      matchedArabic = true;
    }
  }
  const cleaned = translated.replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return CATEGORY_CONFIG[category].englishQuery;
  if (matchedArabic) return cleaned;
  return cleaned;
}

function classifySketchfabLicense(license?: { uid?: string; label?: string; slug?: string }): AssetLicenseInfo {
  const label = (license?.label || '').trim();
  const slug = (license?.slug || '').toLowerCase().trim();
  const lowLabel = label.toLowerCase();

  // Check exact slug first, then fallback to label text
  if (slug === 'cc0' || lowLabel.includes('cc0') || lowLabel.includes('public domain')) {
    return {
      label: label || 'CC0 Public Domain',
      slug: 'cc0',
      commercialAllowed: true,
      attributionRequired: false,
      attributionText: 'Public Domain (CC0)',
      verifiedFromApi: true,
    };
  }
  if (slug === 'by-nc' || slug === 'by-nc-sa' || slug === 'by-nc-nd' || lowLabel.includes('noncommercial')) {
    return {
      label: label || 'CC NonCommercial',
      slug: slug || 'by-nc',
      commercialAllowed: false,
      attributionRequired: true,
      attributionText: 'Non-Commercial only (غير مسموح تجارياً)',
      verifiedFromApi: true,
    };
  }
  if (slug === 'ed' || lowLabel.includes('editorial')) {
    return {
      label: label || 'Editorial',
      slug: 'ed',
      commercialAllowed: false,
      attributionRequired: true,
      attributionText: 'Editorial only (تحريري فقط — ممنوع تجارياً)',
      verifiedFromApi: true,
    };
  }
  if (slug === 'by' || lowLabel === 'cc attribution') {
    return {
      label: label || 'CC Attribution',
      slug: 'by',
      commercialAllowed: true,
      attributionRequired: true,
      attributionText: 'CC-BY — يلزم ذكر اسم المصمّم',
      verifiedFromApi: true,
    };
  }
  if (slug === 'by-sa' || lowLabel.includes('attribution-sharealike')) {
    return {
      label: label || 'CC Attribution-ShareAlike',
      slug: 'by-sa',
      commercialAllowed: true,
      attributionRequired: true,
      attributionText: 'CC-BY-SA — يلزم الإسناد والمشاركة بالمثل',
      verifiedFromApi: true,
    };
  }
  if (slug === 'by-nd' || lowLabel.includes('attribution-noderivs')) {
    return {
      label: label || 'CC Attribution-NoDerivs',
      slug: 'by-nd',
      commercialAllowed: true,
      attributionRequired: true,
      attributionText: 'CC-BY-ND — يلزم الإسناد بدون تعديل',
      verifiedFromApi: true,
    };
  }
  if (slug === 'free-st' || lowLabel.includes('free standard')) {
    return {
      label: label || 'Free Standard',
      slug: 'free-st',
      commercialAllowed: true,
      attributionRequired: false,
      attributionText: 'Sketchfab Free Standard License',
      verifiedFromApi: true,
    };
  }

  return {
    label: label || 'غير موثّق',
    slug: slug || 'unknown',
    commercialAllowed: false,
    attributionRequired: true,
    attributionText: 'يرجى التحقق من الترخيص على صفحة المصدر قبل الاستخدام',
    verifiedFromApi: Boolean(label),
  };
}

function guessUnitType(name: string, fallback?: UnitType): UnitType | undefined {
  const low = name.toLowerCase();
  if (/fighter|jet|warplane|bomber|su-27|f-16|f-22|f-35|aircraft/.test(low)) return 'jet';
  if (/helicopter|gunship|apache|chinook|chopper/.test(low)) return 'heli';
  if (/battle tank|army tank|mbt|abrams|panzer|sherman|t-72|t-90|leopard/.test(low)) return 'tank';
  if (/armored personnel|apc|ifv|humvee|bradley|stryker|btr/.test(low)) return 'apc';
  if (/sam|anti-air|anti aircraft|air defense|patriot|radar/.test(low)) return 'sam';
  if (/artillery|howitzer|mlrs|rocket launcher|cannon|mortar/.test(low)) return 'artillery';
  if (/rpg|anti-tank/.test(low)) return 'rpg';
  if (/soldier|infantry|trooper|commando|marine|rifleman/.test(low)) return 'infantry';
  return fallback;
}

function computeRelevance(
  name: string,
  description: string,
  queryTerms: string[],
  includeRegex: RegExp,
  excludeRegex: RegExp | undefined,
  triangles: number | undefined,
  hasDirectGlb: boolean
): number {
  const n = name.toLowerCase();
  const d = description.toLowerCase();
  if (excludeRegex && excludeRegex.test(n)) return -100;
  let score = 0;
  if (includeRegex.test(n)) score += 35;
  else if (includeRegex.test(d)) score += 10;

  for (const term of queryTerms) {
    if (term.length < 2) continue;
    if (n.includes(term)) score += 28;
    else if (d.includes(term)) score += 8;
  }

  // Prefer game-ready triangle budgets for GPU instancing
  if (typeof triangles === 'number') {
    if (triangles > 0 && triangles <= 15000) score += 18;
    else if (triangles <= 30000) score += 12;
    else if (triangles <= 60000) score += 4;
    else if (triangles > 150000) score -= 10;
  }

  // Prefer direct one-click CC0 GLB imports
  if (hasDirectGlb) score += 15;
  return score;
}

async function getMintCatalog(): Promise<MintCatalogItem[]> {
  const now = Date.now();
  if (mintCache && now - mintCache.fetchedAt < CATALOG_TTL_MS) {
    return mintCache.items;
  }
  const res = await fetch(
    'https://raw.githubusercontent.com/mintdotgg/free-3d-models/main/catalog.json',
    { headers: { 'User-Agent': USER_AGENT } }
  );
  if (!res.ok) throw new Error(`Mint catalog HTTP ${res.status}`);
  const items = (await res.json()) as MintCatalogItem[];
  mintCache = { fetchedAt: now, items };
  return items;
}

async function getPolyHavenModels(): Promise<[string, PolyHavenModelEntry][]> {
  const now = Date.now();
  if (polyHavenCache && now - polyHavenCache.fetchedAt < CATALOG_TTL_MS) {
    return polyHavenCache.items;
  }
  const res = await fetch('https://api.polyhaven.com/assets?t=models', {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`Poly Haven HTTP ${res.status}`);
  const json = (await res.json()) as Record<string, PolyHavenModelEntry>;
  const items = Object.entries(json);
  polyHavenCache = { fetchedAt: now, items };
  return items;
}

async function searchSketchfabFree(query: string): Promise<SketchfabResultItem[]> {
  const key = query.toLowerCase().trim();
  const cached = sketchfabSearchCache.get(key);
  const now = Date.now();
  if (cached && now - cached.fetchedAt < SEARCH_CACHE_TTL_MS) {
    return cached.items;
  }
  const url = new URL('https://api.sketchfab.com/v3/search');
  url.searchParams.set('type', 'models');
  url.searchParams.set('downloadable', 'true');
  url.searchParams.set('q', query);
  url.searchParams.set('count', '24');
  url.searchParams.set('sort_by', '-likeCount');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`Sketchfab HTTP ${res.status}`);
  const data = (await res.json()) as { results?: SketchfabResultItem[] };
  const items = (data.results || []).filter((r) => r.isDownloadable && !r.isAgeRestricted);
  sketchfabSearchCache.set(key, { fetchedAt: now, items });
  return items;
}

function buildFabFreeLinks(query: string, category: AssetCategoryFilter): ExternalFreeSourceLink[] {
  const cfg = CATEGORY_CONFIG[category];
  const finalQuery = query.trim() ? `${query.trim()}` : cfg.fabQuery;
  const links: ExternalFreeSourceLink[] = [
    {
      source: 'fab',
      labelAr: `Fab مجاني — ${cfg.labelAr}`,
      query: finalQuery,
      url: `https://www.fab.com/search?q=${encodeURIComponent(finalQuery)}&is_free=1`,
      noteAr: 'لا يوفر Fab واجهة API عامة. يفتح الرابط بحث الأصول المجانية رسمياً لتقتني الأصل مجاناً وتستورده كـ GLB أو ZIP.',
    },
  ];
  return links;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // 1. Honest status of all 4 free sources (ZERO paid APIs or subscriptions)
  app.get('/api/assets/sources', (_req, res) => {
    const sources: AssetSourceStatus[] = [
      {
        id: 'mint',
        name: 'Mint Free 3D Models',
        nameAr: 'Mint المجاني (CC0)',
        cost: 'free',
        apiStatus: 'live_auto_import',
        downloadModeAr: 'بحث واستيراد GLB مباشر بضغطة واحدة',
        licenseSummaryAr: 'CC0 1.0 (ملكية عامة — مسموح تجارياً بدون إسناد)',
        available: true,
      },
      {
        id: 'polyhaven',
        name: 'Poly Haven',
        nameAr: 'Poly Haven (CC0)',
        cost: 'free',
        apiStatus: 'live_auto_import',
        downloadModeAr: 'بحث واستيراد glTF/GLB + خامات PBR تلقائي',
        licenseSummaryAr: 'CC0 1.0 (مسموح تجارياً — يوصى بذكر Powered by Poly Haven)',
        available: true,
      },
      {
        id: 'sketchfab',
        name: 'Sketchfab Free Downloads',
        nameAr: 'Sketchfab (تنزيلات مجانية)',
        cost: 'free',
        apiStatus: 'live_search_only',
        downloadModeAr: 'بحث حي + معاينة 3D + فحص ترخيص — التنزيل بحسابك المجاني على Sketchfab ثم استيراد ZIP/GLB',
        licenseSummaryAr: 'متعدد التراخيص (CC0 / CC-BY تجاري، ويُستبعد غير التجاري افتراضياً)',
        available: true,
      },
      {
        id: 'fab',
        name: 'Fab Free Assets',
        nameAr: 'Fab المجاني (Epic Games)',
        cost: 'free',
        apiStatus: 'official_free_links',
        downloadModeAr: 'روابط بحث رسمية مفلترة على المجاني فقط (لا توجد API عامة)',
        licenseSummaryAr: 'تحقق من ترخيص كل أصل على Fab عند إضافته لمكتبتك',
        available: true,
      },
    ];
    res.json({ sources, paidServicesUsed: false, zeroCost: true });
  });

  // 2. Unified real free asset search across Mint + Poly Haven + Sketchfab + Fab official links
  app.get('/api/assets/search', async (req, res) => {
    const rawQuery = String(req.query.q || '').trim();
    const categoryParam = String(req.query.category || 'all') as AssetCategoryFilter;
    const category: AssetCategoryFilter = categoryParam in CATEGORY_CONFIG ? categoryParam : 'all';
    const sourceFilter = String(req.query.source || 'all');
    const commercialOnly = String(req.query.commercialOnly ?? 'true') !== 'false';
    const cfg = CATEGORY_CONFIG[category];
    const expandedQuery = translateArabicQuery(rawQuery, category);
    const queryTerms = expandedQuery
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const warnings: string[] = [];
    const results: DiscoveredAsset[] = [];

    const tasks: Promise<void>[] = [];

    // Source A: Mint Free CC0 3D Models + Animated CC0 Soldiers
    if (sourceFilter === 'all' || sourceFilter === 'mint') {
      tasks.push(
        (async () => {
          try {
            // Always check curated animated soldier GLB first for soldier/all searches
            if (
              category === 'soldier' ||
              category === 'all' ||
              /soldier|infantry|trooper|character|animated/i.test(expandedQuery)
            ) {
              for (const animAsset of MINT_ANIMATED_SOLDIERS) {
                results.push(animAsset);
              }
            }

            const items = await getMintCatalog();
            const scored: DiscoveredAsset[] = [];
            for (const m of items) {
              if (!m.glbUrl || !m.name) continue;
              const rel = computeRelevance(
                m.name,
                `${m.description || ''} ${m.categoryName || ''}`,
                queryTerms,
                cfg.includeRegex,
                cfg.excludeRegex,
                m.triangles,
                true
              );
              if (rel < (rawQuery ? 24 : 30)) continue;
              // Skip off-category matches when browsing presets without explicit text
              if (!rawQuery && !cfg.includeRegex.test(m.name)) continue;

              scored.push({
                id: `mint-${m.slug}`,
                source: 'mint',
                sourceLabelAr: 'Mint CC0',
                name: m.name,
                description: m.description,
                author: 'Mint (mint.gg)',
                category: m.categoryName || m.category,
                format: 'GLB',
                thumbnailUrl: m.imageUrl || m.frontImageUrl || '',
                viewerUrl: m.url,
                directGlbUrl: m.glbUrl,
                downloadMode: 'direct_glb',
                triangles: m.triangles,
                byteSize: m.glbBytes,
                hasPbrMaps: (m.textures || 0) > 0,
                style: m.style,
                license: {
                  label: 'CC0 1.0 Public Domain',
                  slug: 'cc0',
                  commercialAllowed: true,
                  attributionRequired: false,
                  attributionText: 'Public Domain (CC0 1.0) — Mint Free 3D Models',
                  verifiedFromApi: true,
                },
                relevanceScore: rel,
                suggestedUnitType: guessUnitType(m.name, cfg.suggestedUnitType),
              });
            }
            scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
            results.push(...scored.slice(0, 18));
          } catch (err) {
            warnings.push(
              `تعذّر الاتصال بمكتبة Mint المجانية: ${err instanceof Error ? err.message : 'خطأ شبكة'}`
            );
          }
        })()
      );
    }

    // Source B: Poly Haven CC0 Models (tactical props, rocks, barrels, crates, walls, barriers)
    if (sourceFilter === 'all' || sourceFilter === 'polyhaven') {
      tasks.push(
        (async () => {
          try {
            const entries = await getPolyHavenModels();
            const scored: DiscoveredAsset[] = [];
            const phRegex = cfg.polyHavenRegex;
            for (const [id, v] of entries) {
              const haystack = `${id} ${v.name} ${(v.tags || []).join(' ')} ${(v.categories || []).join(' ')}`;
              const hasQueryMatch = queryTerms.some((t) => haystack.toLowerCase().includes(t));
              const hasCatMatch = phRegex ? phRegex.test(haystack) : false;
              if (!hasQueryMatch && !(category === 'building' && hasCatMatch) && !(category === 'all' && hasCatMatch && !rawQuery)) {
                continue;
              }
              const rel =
                (hasQueryMatch ? 36 : 0) +
                (hasCatMatch ? 24 : 0) +
                (v.polycount && v.polycount <= 15000 ? 14 : 6);
              if (rel < 24) continue;
              const authors = Object.keys(v.authors || {}).join(', ') || 'Poly Haven';
              scored.push({
                id: `polyhaven-${id}`,
                source: 'polyhaven',
                sourceLabelAr: 'Poly Haven CC0',
                name: v.name || id,
                description: v.description,
                author: authors,
                category: (v.categories || ['environment']).join(' / '),
                format: 'glTF',
                thumbnailUrl: `https://cdn.polyhaven.com/asset_img/thumbs/${encodeURIComponent(id)}.png?width=512`,
                viewerUrl: `https://polyhaven.com/a/${encodeURIComponent(id)}`,
                polyHavenAssetId: id,
                downloadMode: 'polyhaven_pack',
                triangles: v.polycount,
                hasPbrMaps: true,
                style: 'realistic',
                license: {
                  label: 'CC0 1.0 Public Domain',
                  slug: 'cc0',
                  commercialAllowed: true,
                  attributionRequired: false,
                  attributionText: 'Powered by Poly Haven (CC0 1.0 Public Domain)',
                  verifiedFromApi: true,
                },
                relevanceScore: rel,
                suggestedUnitType: undefined,
              });
            }
            scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
            results.push(...scored.slice(0, 12));
          } catch (err) {
            warnings.push(
              `تعذّر الاتصال بـ Poly Haven: ${err instanceof Error ? err.message : 'خطأ شبكة'}`
            );
          }
        })()
      );
    }

    // Source C: Sketchfab Public Search API v3 (NO KEY needed, strict license verification)
    if (sourceFilter === 'all' || sourceFilter === 'sketchfab') {
      tasks.push(
        (async () => {
          try {
            const items = await searchSketchfabFree(expandedQuery);
            for (const item of items) {
              const lic = classifySketchfabLicense(item.license);
              if (commercialOnly && !lic.commercialAllowed) continue;
              const thumbs = item.thumbnails?.images || [];
              const bestThumb =
                thumbs.find((t) => t.width >= 300 && t.width <= 720)?.url ||
                thumbs[0]?.url ||
                '';
              const authorName = item.user?.displayName || item.user?.username || 'Sketchfab Creator';
              const rel = computeRelevance(
                item.name || '',
                item.description || '',
                queryTerms,
                cfg.includeRegex,
                cfg.excludeRegex,
                item.faceCount,
                false
              );
              results.push({
                id: `sketchfab-${item.uid}`,
                source: 'sketchfab',
                sourceLabelAr: 'Sketchfab مجاني',
                name: item.name,
                description: (item.description || '').slice(0, 220),
                author: authorName,
                category: (item.categories || []).map((c) => c.name).join(' / ') || cfg.labelAr,
                format: 'glTF',
                thumbnailUrl: bestThumb,
                viewerUrl: item.viewerUrl || `https://sketchfab.com/3d-models/${item.uid}`,
                embedUrl: item.embedUrl || `https://sketchfab.com/models/${item.uid}/embed`,
                downloadMode: 'external_free_login',
                triangles: item.faceCount,
                animationCount: item.animationCount,
                hasPbrMaps: true,
                license: {
                  ...lic,
                  attributionText: lic.attributionRequired
                    ? `${lic.label} — © ${authorName} (Sketchfab)`
                    : `${lic.label} — ${authorName}`,
                },
                relevanceScore: rel + (item.likeCount ? Math.min(18, Math.floor(item.likeCount / 40)) : 0),
                suggestedUnitType: guessUnitType(item.name || '', cfg.suggestedUnitType),
              });
            }
          } catch (err) {
            warnings.push(
              `تعذّر البحث في Sketchfab: ${err instanceof Error ? err.message : 'خطأ شبكة'}`
            );
          }
        })()
      );
    }

    await Promise.all(tasks);

    // Final safety filter on commercialOnly across ALL sources
    const verified = commercialOnly
      ? results.filter((r) => r.license.commercialAllowed && r.license.verifiedFromApi)
      : results;

    verified.sort((a, b) => b.relevanceScore - a.relevanceScore);

    const countsBySource = {
      mint: verified.filter((r) => r.source === 'mint').length,
      polyhaven: verified.filter((r) => r.source === 'polyhaven').length,
      sketchfab: verified.filter((r) => r.source === 'sketchfab').length,
    };

    const payload: DiscoverySearchResponse = {
      query: rawQuery,
      expandedQuery,
      category,
      commercialOnly,
      results: verified,
      countsBySource,
      externalFreeLinks: buildFabFreeLinks(expandedQuery, category),
      warnings,
      cachedAt: Date.now(),
    };
    res.json(payload);
  });

  // 3. Poly Haven glTF package manifest (chooses 1k for fast GPU instancing, fallback 2k)
  app.get('/api/assets/polyhaven-files/:id', async (req, res) => {
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      res.status(400).json({ error: 'معرّف أصل غير صالح' });
      return;
    }
    try {
      const apiRes = await fetch(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!apiRes.ok) {
        res.status(apiRes.status).json({ error: `Poly Haven files HTTP ${apiRes.status}` });
        return;
      }
      const data = (await apiRes.json()) as {
        gltf?: Record<
          string,
          { gltf?: { url?: string; include?: Record<string, { url?: string }> } }
        >;
      };
      const gltfBlock = data.gltf || {};
      const preferredOrder = ['1k', '2k', '4k'];
      const chosenRes =
        preferredOrder.find((r) => gltfBlock[r]?.gltf?.url) || Object.keys(gltfBlock)[0];
      const chosen = chosenRes ? gltfBlock[chosenRes]?.gltf : undefined;
      if (!chosen?.url) {
        res.status(404).json({ error: 'لا توجد نسخة glTF متاحة لهذا الأصل في Poly Haven' });
        return;
      }
      const files: Record<string, string> = {};
      for (const [relPath, entry] of Object.entries(chosen.include || {})) {
        if (entry?.url) files[relPath] = entry.url;
      }
      const payload: PolyHavenGltfPackResponse = {
        assetId: id,
        resolution: chosenRes,
        gltfUrl: chosen.url,
        files,
        attributionText: 'Powered by Poly Haven (CC0 1.0 Public Domain)',
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذّر جلب ملفات Poly Haven',
      });
    }
  });

  // 3b. Real Poly Haven CC0 1K PBR Terrain & Road Textures (zero cost, cached)
  const pbrCache = new Map<string, { fetchedAt: number; data: Record<string, unknown> }>();
  const MAP_TERRAIN_TEXTURE_IDS: Record<string, string> = {
    valley: 'aerial_grass_rock',
    desert: 'sand_01',
    winter: 'snow_02',
    urban: 'concrete_floor_02',
  };

  async function fetchPolyHavenTexSet(assetId: string) {
    const res = await fetch(`https://api.polyhaven.com/files/${encodeURIComponent(assetId)}`, {
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) throw new Error(`Poly Haven texture HTTP ${res.status}`);
    const data = (await res.json()) as {
      Diffuse?: Record<string, { jpg?: { url?: string } }>;
      nor_gl?: Record<string, { jpg?: { url?: string } }>;
      Rough?: Record<string, { jpg?: { url?: string } }>;
    };
    const diffuseUrl = data.Diffuse?.['1k']?.jpg?.url;
    if (!diffuseUrl) throw new Error(`Missing 1k Diffuse for ${assetId}`);
    return {
      assetId,
      diffuseUrl,
      normalUrl: data.nor_gl?.['1k']?.jpg?.url,
      roughnessUrl: data.Rough?.['1k']?.jpg?.url,
    };
  }

  app.get('/api/assets/pbr-textures/:mapId', async (req, res) => {
    const mapId = String(req.params.mapId || 'valley');
    const safeMap = mapId in MAP_TERRAIN_TEXTURE_IDS ? mapId : 'valley';
    const cached = pbrCache.get(safeMap);
    if (cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) {
      res.json(cached.data);
      return;
    }
    try {
      const [terrain, road] = await Promise.all([
        fetchPolyHavenTexSet(MAP_TERRAIN_TEXTURE_IDS[safeMap]),
        fetchPolyHavenTexSet('asphalt_02'),
      ]);
      const data = {
        mapId: safeMap,
        terrain,
        road,
        attributionText: 'Powered by Poly Haven (CC0 1.0 Public Domain)',
      };
      pbrCache.set(safeMap, { fetchedAt: Date.now(), data });
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'تعذر جلب خامات PBR من Poly Haven',
      });
    }
  });

  // 4. Allowlisted HTTPS proxy download for Mint CC0 GLBs & Poly Haven CC0 glTF/textures (CORS-safe)
  app.get('/api/assets/proxy-file', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'رابط غير صالح' });
      return;
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_PROXY_HOSTS.has(parsed.hostname)) {
      res.status(403).json({ error: 'المصدر غير مسموح به عبر الوسيط' });
      return;
    }

    try {
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const contentLen = Number(upstream.headers.get('content-length') || '0');
      if (contentLen > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({ error: 'حجم الملف يتجاوز الحد الأقصى المسموح (45MB)' });
        return;
      }
      const ab = await upstream.arrayBuffer();
      if (ab.byteLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({ error: 'حجم الملف يتجاوز الحد الأقصى المسموح (45MB)' });
        return;
      }
      const ct = upstream.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(ab));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'فشل تنزيل الملف من المصدر الرسمي',
      });
    }
  });

  // 5. Project-Disk Persistence (public/assets-manifest.json + public/models/<slot>.glb + public/thumbnails/<slot>.*)
  const PUBLIC_DIR = path.resolve(__dirname, 'public');
  const MODELS_DIR = path.join(PUBLIC_DIR, 'models');
  const THUMBS_DIR = path.join(PUBLIC_DIR, 'thumbnails');
  const MANIFEST_PATH = path.join(PUBLIC_DIR, 'assets-manifest.json');
  const MAX_REPO_GLB_BYTES = 25 * 1024 * 1024; // 25 MB safety limit per file for GitHub

  const VALID_ASSET_SLOTS = new Set([
    'infantry',
    'rpg',
    'apc',
    'tank',
    'sam',
    'artillery',
    'heli',
    'jet',
    'hq_command',
    'barracks',
    'bunker',
    'watchtower',
    'depot',
    'env_rock',
  ]);

  const ALLOWED_THUMB_HOSTS = new Set([
    'mint.gg',
    'cdn.mint.gg',
    'raw.githubusercontent.com',
    'cdn.polyhaven.com',
    'dl.polyhaven.org',
  ]);

  function ensureProjectDirs() {
    if (!fs.existsSync(PUBLIC_DIR)) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true });
    if (!fs.existsSync(THUMBS_DIR)) fs.mkdirSync(THUMBS_DIR, { recursive: true });
  }

  const DEFAULT_SLOT_LABELS: Record<string, string> = {
    infantry: 'Special Forces Soldier',
    rpg: 'Female Soldier in Camouflage',
    apc: 'APC',
    tank: 'Tank',
    sam: 'Air Defense SAM',
    artillery: 'Artillery',
    heli: 'Military Helicopter',
    jet: 'Fighter Jet',
    hq_command: 'Command HQ',
    barracks: 'Barracks',
    bunker: 'Concrete Bunker',
    watchtower: 'Watchtower',
    depot: 'Supply Depot',
    env_rock: 'Terrain Formation',
  };

  function readManifestFile(): {
    version: 1;
    updatedAt: number;
    slots: Record<string, Record<string, unknown>>;
  } {
    let manifest: {
      version: 1;
      updatedAt: number;
      slots: Record<string, Record<string, unknown>>;
    } = { version: 1, updatedAt: Date.now(), slots: {} };

    try {
      if (fs.existsSync(MANIFEST_PATH)) {
        const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
        if (raw && typeof raw === 'object' && raw.slots && typeof raw.slots === 'object') {
          manifest = raw;
        }
      }
    } catch {
      // Keep default shell and reconcile from disk below
    }

    // Auto-reconcile any existing .glb files on disk whose metadata was lost
    if (fs.existsSync(MODELS_DIR)) {
      let dirty = false;
      for (const slot of VALID_ASSET_SLOTS) {
        if (manifest.slots[slot]) continue;
        const glbPath = path.join(MODELS_DIR, `${slot}.glb`);
        if (!fs.existsSync(glbPath)) continue;
        const stat = fs.statSync(glbPath);
        if (stat.size < 12) continue;
        let thumbPath: string | undefined;
        for (const ext of ['webp', 'png', 'jpg']) {
          if (fs.existsSync(path.join(THUMBS_DIR, `${slot}.${ext}`))) {
            thumbPath = `/thumbnails/${slot}.${ext}`;
            break;
          }
        }
        manifest.slots[slot] = {
          slot,
          id: `disk-${slot}`,
          name: DEFAULT_SLOT_LABELS[slot] || slot,
          source: 'mint',
          sourceUrl: 'https://mint.gg',
          author: 'Mint',
          licenseLabel: 'CC0 (مجاني وتجاري)',
          licenseSlug: 'cc0',
          commercialAllowed: true,
          attributionRequired: false,
          attributionText: '',
          localGlbPath: `/models/${slot}.glb`,
          localThumbnailPath: thumbPath,
          triangles: 19000,
          byteSize: stat.size,
          hasPbrMaps: true,
          savedAt: stat.mtimeMs || Date.now(),
        };
        dirty = true;
      }
      if (dirty) {
        writeManifestFile(manifest);
      }
    }

    return manifest;
  }

  function writeManifestFile(manifest: {
    version: 1;
    updatedAt: number;
    slots: Record<string, Record<string, unknown>>;
  }) {
    ensureProjectDirs();
    manifest.updatedAt = Date.now();
    const tmpPath = `${MANIFEST_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(tmpPath, MANIFEST_PATH);
  }

  function removeThumbFiles(slot: string) {
    if (!fs.existsSync(THUMBS_DIR)) return;
    for (const f of fs.readdirSync(THUMBS_DIR)) {
      if (f.startsWith(`${slot}.`)) {
        try {
          fs.unlinkSync(path.join(THUMBS_DIR, f));
        } catch {
          // ignore
        }
      }
    }
  }

  app.get('/api/assets/manifest', (_req, res) => {
    res.json(readManifestFile());
  });

  app.post(
    '/api/assets/project-slot/:slot',
    express.raw({ type: 'application/octet-stream', limit: '26mb' }),
    (req, res) => {
      const slot = String(req.params.slot || '');
      if (!VALID_ASSET_SLOTS.has(slot)) {
        res.status(400).json({ error: 'اسم الخانة غير صالح' });
        return;
      }
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 12) {
        res.status(400).json({ error: 'بيانات ملف GLB فارغة أو غير صالحة' });
        return;
      }
      if (buf.length > MAX_REPO_GLB_BYTES) {
        res.status(413).json({ error: 'حجم الملف يتجاوز 25MB (حد الحفظ الآمن لـ GitHub)' });
        return;
      }
      // Verify "glTF" binary magic bytes
      if (buf[0] !== 0x67 || buf[1] !== 0x6c || buf[2] !== 0x54 || buf[3] !== 0x46) {
        res.status(400).json({ error: 'الملف ليس بصيغة GLB ثنائية صالحة' });
        return;
      }
      ensureProjectDirs();
      const filePath = path.join(MODELS_DIR, `${slot}.glb`);
      fs.writeFileSync(filePath, buf);
      res.json({ ok: true, slot, localGlbPath: `/models/${slot}.glb`, byteSize: buf.length });
    }
  );

  app.post(
    '/api/assets/project-thumbnail/:slot',
    express.raw({ type: ['image/webp', 'image/png', 'application/octet-stream'], limit: '2mb' }),
    (req, res) => {
      const slot = String(req.params.slot || '');
      if (!VALID_ASSET_SLOTS.has(slot)) {
        res.status(400).json({ error: 'اسم الخانة غير صالح' });
        return;
      }
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 32) {
        res.status(400).json({ error: 'بيانات الصورة فارغة أو غير صالحة' });
        return;
      }
      const isWebp =
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP';
      const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      if (!isWebp && !isPng) {
        res.status(400).json({ error: 'صيغة الصورة يجب أن تكون WebP أو PNG' });
        return;
      }
      ensureProjectDirs();
      removeThumbFiles(slot);
      const ext = isWebp ? 'webp' : 'png';
      fs.writeFileSync(path.join(THUMBS_DIR, `${slot}.${ext}`), buf);
      const manifest = readManifestFile();
      if (manifest.slots[slot]) {
        manifest.slots[slot].localThumbnailPath = `/thumbnails/${slot}.${ext}`;
        writeManifestFile(manifest);
      }
      res.json({ ok: true, slot, localThumbnailPath: `/thumbnails/${slot}.${ext}` });
    }
  );

  app.post('/api/assets/project-meta', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const slot = String(body?.slot || '');
    if (!VALID_ASSET_SLOTS.has(slot)) {
      res.status(400).json({ error: 'اسم الخانة غير صالح' });
      return;
    }

    ensureProjectDirs();
    let localThumbnailPath: string | undefined;
    const remoteThumb = typeof body.remoteThumbnailUrl === 'string' ? body.remoteThumbnailUrl : '';
    if (remoteThumb) {
      try {
        const u = new URL(remoteThumb);
        if (u.protocol === 'https:' && ALLOWED_THUMB_HOSTS.has(u.hostname)) {
          const tr = await fetch(u.toString(), { headers: { 'User-Agent': USER_AGENT } });
          if (tr.ok) {
            const ct = (tr.headers.get('content-type') || '').toLowerCase();
            const ext = ct.includes('webp')
              ? 'webp'
              : ct.includes('png')
              ? 'png'
              : 'jpg';
            const tb = Buffer.from(await tr.arrayBuffer());
            if (tb.length > 0 && tb.length <= 5 * 1024 * 1024) {
              removeThumbFiles(slot);
              fs.writeFileSync(path.join(THUMBS_DIR, `${slot}.${ext}`), tb);
              localThumbnailPath = `/thumbnails/${slot}.${ext}`;
            }
          }
        }
      } catch {
        // Non-fatal: keep remote thumbnail URL
      }
    } else if (String(body.source || '') === 'upload') {
      // Remove stale previous thumbnail (e.g., old plane image) when replacing with a local upload
      removeThumbFiles(slot);
    }

    const glbExists = fs.existsSync(path.join(MODELS_DIR, `${slot}.glb`));
    const manifest = readManifestFile();
    const entry: Record<string, unknown> = {
      slot,
      id: String(body.id || slot),
      name: String(body.name || slot),
      source: String(body.source || 'upload'),
      sourceUrl: String(body.sourceUrl || ''),
      author: String(body.author || ''),
      licenseLabel: String(body.licenseLabel || ''),
      licenseSlug: String(body.licenseSlug || ''),
      commercialAllowed: Boolean(body.commercialAllowed),
      attributionRequired: Boolean(body.attributionRequired),
      attributionText: String(body.attributionText || ''),
      localGlbPath: glbExists ? `/models/${slot}.glb` : undefined,
      localThumbnailPath: localThumbnailPath ?? (typeof body.localThumbnailPath === 'string' ? body.localThumbnailPath : undefined),
      remoteThumbnailUrl: remoteThumb || undefined,
      triangles: Number(body.triangles || 0),
      byteSize: Number(body.byteSize || 0),
      hasPbrMaps: Boolean(body.hasPbrMaps),
      savedAt: Number(body.savedAt || Date.now()),
    };
    manifest.slots[slot] = entry;
    writeManifestFile(manifest);
    res.json({ ok: true, entry, manifestUpdatedAt: manifest.updatedAt });
  });

  app.delete('/api/assets/project-slot/:slot', (req, res) => {
    const slot = String(req.params.slot || '');
    if (!VALID_ASSET_SLOTS.has(slot)) {
      res.status(400).json({ error: 'اسم الخانة غير صالح' });
      return;
    }
    const glbPath = path.join(MODELS_DIR, `${slot}.glb`);
    if (fs.existsSync(glbPath)) {
      try {
        fs.unlinkSync(glbPath);
      } catch {
        // ignore
      }
    }
    removeThumbFiles(slot);
    const manifest = readManifestFile();
    delete manifest.slots[slot];
    writeManifestFile(manifest);
    res.json({ ok: true, slot });
  });

  // Always serve dynamically saved project assets directly from disk with no stale cache
  const noCacheStatic = {
    maxAge: 0,
    etag: true,
    setHeaders: (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    },
  };
  app.use('/models', express.static(MODELS_DIR, noCacheStatic));
  app.use('/models', (_req, res) => {
    res.status(404).json({ error: 'Model file not found' });
  });
  app.use('/thumbnails', express.static(THUMBS_DIR, noCacheStatic));
  app.use('/thumbnails', (_req, res) => {
    res.status(404).json({ error: 'Thumbnail file not found' });
  });
  app.get('/assets-manifest.json', (_req, res) => {
    if (fs.existsSync(MANIFEST_PATH)) {
      res.sendFile(MANIFEST_PATH);
    } else {
      res.json({ version: 1, updatedAt: Date.now(), slots: {} });
    }
  });

  // Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Khat-Nar] Server running at http://0.0.0.0:${PORT} (zero paid APIs)`);
  });
}

startServer().catch((err) => {
  console.error('[Khat-Nar] Fatal server error:', err);
  process.exit(1);
});
