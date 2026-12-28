import {
  ConnectionStatus,
  GameSettings,
  MapId,
  SpawnCommand,
  Team,
  UnitType,
} from './types';

export interface AdapterCallbacks {
  onSpawn: (cmd: SpawnCommand) => void;
  onMapVote?: (mapId: MapId, sender: string) => void;
  onStatusChange: (status: ConnectionStatus, detail: string) => void;
  onLog: (line: string) => void;
}

const VALID_UNITS = new Set<UnitType>([
  'infantry',
  'rpg',
  'apc',
  'tank',
  'sam',
  'artillery',
  'heli',
  'jet',
]);

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function splitKeywords(csv: string): string[] {
  return csv
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Dual Event Adapter supporting both real TikFinity WebSocket payloads
 * (including profilePictureUrl avatars & chat map voting) and simple JSON.
 */
export class TikTokBridgeAdapter {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private settings: GameSettings;
  private callbacks: AdapterCallbacks;
  private viewerTeams = new Map<string, Team>();
  private likeBuckets = new Map<string, number>();
  private alternateTeam: Team = 'red';
  private giftComboTracker = new Map<string, number>();

  constructor(settings: GameSettings, callbacks: AdapterCallbacks) {
    this.settings = settings;
    this.callbacks = callbacks;
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = settings;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getViewerCount(): number {
    return this.viewerTeams.size;
  }

  public connect(wsUrl?: string): void {
    const targetUrl = (wsUrl ?? this.settings.wsUrl).trim();
    if (!targetUrl) {
      this.setStatus('error', 'الرابط فارغ');
      return;
    }

    this.disconnect(true);

    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      targetUrl.startsWith('ws://') &&
      !targetUrl.includes('127.0.0.1') &&
      !targetUrl.includes('localhost')
    ) {
      this.setStatus('error', 'المتصفح يمنع ws:// غير مشفّر من صفحة HTTPS — استخدم wss:// أو شغّل محلياً');
      return;
    }

    this.setStatus('connecting', `جاري الاتصال بـ ${targetUrl}`);
    this.callbacks.onLog(`محاولة اتصال: ${targetUrl}`);

    try {
      const socket = new WebSocket(targetUrl);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.setStatus('connected', `متصل بـ ${targetUrl}`);
        this.callbacks.onLog('تم الاتصال بالجسر بنجاح — جاهز لاستقبال أحداث البث.');
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        this.ingestRawJson(event.data);
      };

      socket.onerror = () => {
        if (this.ws !== socket) return;
        this.setStatus(
          'error',
          'تعذّر الاتصال بالجسر. تأكد من تشغيل TikFinity وتفعيل WebSocket (أو استخدم wss://).'
        );
        this.callbacks.onLog('خطأ اتصال WebSocket (تأكد من المنفذ 21213).');
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.status !== 'error') {
          this.setStatus('disconnected', 'غير متصل');
        }
        this.callbacks.onLog('انقطع الاتصال بالجسر.');
      };
    } catch {
      this.setStatus('error', 'رابط WebSocket غير صالح.');
      this.callbacks.onLog('فشل فتح الاتصال: تأكد أن الرابط يبدأ بـ ws:// أو wss://');
    }
  }

  public disconnect(silent = false): void {
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.close();
      } catch {
        // Ignore close errors
      }
    }
    if (!silent) {
      this.setStatus('disconnected', 'غير متصل');
    }
  }

  public ingestRawJson(rawJson: string): { ok: boolean; summary: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { ok: false, summary: 'صيغة JSON غير صالحة' };
    }

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, summary: 'الرسالة ليست كائن JSON' };
    }

    const record = parsed as Record<string, unknown>;
    const mode = this.settings.adapterMode;

    // 1) Custom simple format: { team, unit, count, sender, avatarUrl? }
    if (
      (mode === 'auto' || mode === 'custom') &&
      typeof record.team === 'string' &&
      typeof record.unit === 'string'
    ) {
      const teamRaw = record.team.toLowerCase();
      const unitRaw = record.unit.toLowerCase() as UnitType;
      if ((teamRaw !== 'red' && teamRaw !== 'blue') || !VALID_UNITS.has(unitRaw)) {
        return { ok: false, summary: 'قيم team أو unit غير مدعومة' };
      }
      const count = Math.max(1, Math.min(20, Math.floor(Number(record.count ?? 1)) || 1));
      const sender = String(record.sender ?? 'مشاهد').slice(0, 18);
      const avatarUrl = this.extractAvatar(record);
      this.viewerTeams.set(sender.toLowerCase(), teamRaw);

      this.callbacks.onSpawn({
        team: teamRaw,
        unit: unitRaw,
        count,
        sender,
        source: 'custom_ws',
        avatarUrl,
      });
      return { ok: true, summary: `إنزال مخصص: ${sender} -> ${unitRaw} (${teamRaw})` };
    }

    // 2) Real TikFinity format: { event: "chat" | "gift" | "like", data: { ... } }
    if (mode === 'auto' || mode === 'tikfinity') {
      const eventName = normalizeText(record.event ?? record.type);
      const data =
        record.data && typeof record.data === 'object'
          ? (record.data as Record<string, unknown>)
          : record;

      if (eventName === 'chat' || eventName === 'comment') {
        return this.handleChatEvent(data);
      }
      if (eventName === 'gift') {
        return this.handleGiftEvent(data);
      }
      if (eventName === 'like') {
        return this.handleLikeEvent(data);
      }
      if (eventName === 'follow' || eventName === 'share') {
        const sender = this.extractSender(data);
        const avatarUrl = this.extractAvatar(data);
        const team = this.resolveViewerTeam(sender);
        this.callbacks.onSpawn({
          team,
          unit: 'infantry',
          count: 1,
          sender,
          source: 'tiktok_like',
          avatarUrl,
        });
        return { ok: true, summary: `${eventName}: ${sender} -> فصيل مشاة (${team})` };
      }
    }

    return { ok: false, summary: 'نوع الحدث غير معروف لهذا المحوّل' };
  }

  private extractSender(data: Record<string, unknown>): string {
    const raw = data.nickname ?? data.uniqueId ?? data.sender ?? data.username ?? 'مشاهد';
    return String(raw).trim().slice(0, 18) || 'مشاهد';
  }

  private extractAvatar(data: Record<string, unknown>): string | undefined {
    const url = data.profilePictureUrl ?? data.avatarUrl ?? data.avatar;
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return url;
    }
    return undefined;
  }

  private resolveViewerTeam(sender: string): Team {
    const key = sender.toLowerCase();
    const existing = this.viewerTeams.get(key);
    if (existing) return existing;
    const assigned = this.alternateTeam;
    this.alternateTeam = assigned === 'red' ? 'blue' : 'red';
    this.viewerTeams.set(key, assigned);
    return assigned;
  }

  private handleChatEvent(data: Record<string, unknown>): { ok: boolean; summary: string } {
    const sender = this.extractSender(data);
    const comment = normalizeText(data.comment ?? data.message ?? data.text);

    // Optional live chat map switches
    if (comment.includes('صحراء') || comment === 'desert') {
      this.callbacks.onMapVote?.('desert', sender);
      return { ok: true, summary: `${sender} بدّل الخريطة إلى الصحراء` };
    }
    if (comment.includes('مدينة') || comment === 'urban' || comment === 'city') {
      this.callbacks.onMapVote?.('urban', sender);
      return { ok: true, summary: `${sender} بدّل الخريطة إلى المدينة` };
    }
    if (comment.includes('ثلج') || comment === 'winter' || comment === 'snow') {
      this.callbacks.onMapVote?.('winter', sender);
      return { ok: true, summary: `${sender} بدّل الخريطة إلى الثلج` };
    }
    if (comment.includes('وادي') || comment === 'valley') {
      this.callbacks.onMapVote?.('valley', sender);
      return { ok: true, summary: `${sender} بدّل الخريطة إلى الوادي` };
    }

    const redKeys = splitKeywords(this.settings.redKeywords);
    const blueKeys = splitKeywords(this.settings.blueKeywords);
    const matchedRed = redKeys.some((k) => comment === k || comment.includes(k));
    const matchedBlue = blueKeys.some((k) => comment === k || comment.includes(k));

    if (matchedRed && !matchedBlue) {
      this.viewerTeams.set(sender.toLowerCase(), 'red');
      this.callbacks.onLog(`${sender} انضم إلى ${this.settings.redTeamName}`);
      return { ok: true, summary: `${sender} اختار الأحمر` };
    }
    if (matchedBlue && !matchedRed) {
      this.viewerTeams.set(sender.toLowerCase(), 'blue');
      this.callbacks.onLog(`${sender} انضم إلى ${this.settings.blueTeamName}`);
      return { ok: true, summary: `${sender} اختار الأزرق` };
    }
    return { ok: true, summary: `تعليق من ${sender} بدون أمر فريق` };
  }

  private handleLikeEvent(data: Record<string, unknown>): { ok: boolean; summary: string } {
    const sender = this.extractSender(data);
    const avatarUrl = this.extractAvatar(data);
    const count = Math.max(1, Math.floor(Number(data.likeCount ?? data.count ?? 1)) || 1);
    const threshold = Math.max(5, Math.min(200, this.settings.likesPerSquad));
    const key = sender.toLowerCase();
    const nextTotal = (this.likeBuckets.get(key) ?? 0) + count;
    const squadsToSpawn = Math.floor(nextTotal / threshold);
    this.likeBuckets.set(key, nextTotal % threshold);

    if (squadsToSpawn > 0) {
      const team = this.resolveViewerTeam(sender);
      this.callbacks.onSpawn({
        team,
        unit: 'infantry',
        count: Math.min(5, squadsToSpawn),
        sender,
        source: 'tiktok_like',
        avatarUrl,
      });
      return { ok: true, summary: `لايكات ${sender} (${count}) -> ${squadsToSpawn} فصيل (${team})` };
    }
    return { ok: true, summary: `تم تجميع لايكات ${sender}: ${nextTotal}/${threshold}` };
  }

  private handleGiftEvent(data: Record<string, unknown>): { ok: boolean; summary: string } {
    const sender = this.extractSender(data);
    const avatarUrl = this.extractAvatar(data);
    const giftNameRaw = String(data.giftName ?? data.gift ?? 'Gift').trim();
    const giftNameLower = giftNameRaw.toLowerCase();
    const perGiftCoins = Math.max(
      1,
      Number(data.diamondCount ?? data.giftCost ?? data.coins ?? 1) || 1
    );
    const repeatCount = Math.max(1, Math.floor(Number(data.repeatCount ?? data.count ?? 1)) || 1);
    const giftId = String(data.giftId ?? giftNameLower);
    const repeatEnd = data.repeatEnd !== false;

    const comboKey = `${sender.toLowerCase()}:${giftId}`;
    const prevRepeat = this.giftComboTracker.get(comboKey) ?? 0;
    const delta = repeatCount > prevRepeat ? repeatCount - prevRepeat : repeatCount;

    if (repeatEnd) {
      this.giftComboTracker.delete(comboKey);
    } else {
      this.giftComboTracker.set(comboKey, repeatCount);
    }

    const totalCoins = perGiftCoins * delta;
    const rule = this.matchGiftRule(giftNameLower, perGiftCoins);
    const team: Team =
      rule.forceTeam === 'red' || rule.forceTeam === 'blue'
        ? rule.forceTeam
        : this.resolveViewerTeam(sender);

    this.callbacks.onSpawn({
      team,
      unit: rule.unit,
      count: Math.min(10, Math.max(1, delta)),
      sender,
      source: 'tiktok_gift',
      coins: totalCoins,
      giftName: giftNameRaw,
      avatarUrl,
    });

    return {
      ok: true,
      summary: `هدية ${giftNameRaw} ×${delta} من ${sender} -> ${rule.unit} (${team})`,
    };
  }

  private matchGiftRule(giftNameLower: string, perGiftCoins: number) {
    for (const rule of this.settings.giftRules) {
      const names = splitKeywords(rule.customGiftNames);
      if (names.length > 0 && names.some((n) => giftNameLower.includes(n))) {
        return rule;
      }
    }
    const sorted = [...this.settings.giftRules].sort((a, b) => b.minCoins - a.minCoins);
    for (const rule of sorted) {
      if (perGiftCoins >= rule.minCoins) {
        return rule;
      }
    }
    return sorted[sorted.length - 1] ?? this.settings.giftRules[0];
  }

  private setStatus(status: ConnectionStatus, detail: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, detail);
  }
}
