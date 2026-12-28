import { DEFAULT_SETTINGS, GameSettings, MatchStats } from './types';

const SETTINGS_KEY = 'frontline_tiktok_settings_v3';
const STATS_KEY = 'frontline_tiktok_stats_v1';

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      giftRules:
        Array.isArray(parsed.giftRules) && parsed.giftRules.length >= 6
          ? parsed.giftRules
          : DEFAULT_SETTINGS.giftRules,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadStats(): MatchStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { redWins: 0, blueWins: 0, roundNumber: 1 };
    const parsed = JSON.parse(raw) as Partial<MatchStats>;
    return {
      redWins: typeof parsed.redWins === 'number' ? parsed.redWins : 0,
      blueWins: typeof parsed.blueWins === 'number' ? parsed.blueWins : 0,
      roundNumber: typeof parsed.roundNumber === 'number' && parsed.roundNumber >= 1 ? parsed.roundNumber : 1,
    };
  } catch {
    return { redWins: 0, blueWins: 0, roundNumber: 1 };
  }
}

export function saveStats(stats: MatchStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage errors
  }
}
