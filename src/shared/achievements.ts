export interface AchievementDef {
  readonly id: string;
  readonly icon: string;
  readonly title: string;
  readonly description: string;
}

export interface AchievementEvalContext {
  readonly islandsOwned: number;
  readonly inhabitants: number;
  readonly gold: number;
  readonly highestTier: number;
  readonly piratesSunk: number;
  readonly completedQuests: number;
  readonly hasCompletedMonument: boolean;
  readonly hasShipOfTheLine: boolean;
  readonly hasAlliance: boolean;
  readonly wallCount: number;
  readonly warshipCount: number;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'first_colony',
    icon: '🏝',
    title: 'Erste Kolonie',
    description: 'Gründe deine erste eigene Siedlung mit einem Kontor.',
  },
  {
    id: 'metropolis_50',
    icon: '🏘',
    title: 'Blühende Stadt',
    description: 'Erreiche 50 Einwohner in deinem Inselreich.',
  },
  {
    id: 'trade_prince',
    icon: '💰',
    title: 'Handelsfürst',
    description: 'Häufe mindestens 10.000 Gold in deiner Schatzkammer an.',
  },
  {
    id: 'pirate_hunter',
    icon: '🏴‍☠️',
    title: 'Piratenjäger',
    description: 'Versenke mindestens 2 Piratenschiffe auf hoher See.',
  },
  {
    id: 'cathedral_master',
    icon: '⛪',
    title: 'Dombaumeister',
    description: 'Vollende die Große Kathedrale (Phase IV).',
  },
  {
    id: 'archipelago_lord',
    icon: '🧭',
    title: 'Herr des Archipels',
    description: 'Beherrsche mindestens 3 Inseln gleichzeitig.',
  },
  {
    id: 'peacemaker',
    icon: '🤝',
    title: 'Friedensstifter',
    description: 'Schließe ein festes Bündnis mit einer anderen Fraktion.',
  },
  {
    id: 'grand_admiral',
    icon: '👑',
    title: 'Großadmiral',
    description: 'Stelle ein Linienschiff oder mindestens 3 Kriegsschiffe in Dienst.',
  },
  {
    id: 'quest_master',
    icon: '📜',
    title: 'Auftragsmeister',
    description: 'Erfülle 3 dynamische Nebenaufträge erfolgreich.',
  },
  {
    id: 'fortress_builder',
    icon: '🧱',
    title: 'Wehrhafte Festung',
    description: 'Befestige deine Siedlung mit mindestens 6 Stadtmauern.',
  },
];

const STORAGE_KEY = 'uh_web_achievements_v1';

export function loadUnlockedAchievements(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

export function saveUnlockedAchievements(unlocked: ReadonlySet<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...unlocked]));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

/**
 * Evaluates all achievements against the current world metrics and returns
 * any newly unlocked AchievementDefs (and mutates `unlocked` in place).
 */
export function evaluateAchievements(
  ctx: AchievementEvalContext,
  unlocked: Set<string>,
): AchievementDef[] {
  const newlyUnlocked: AchievementDef[] = [];
  const check = (id: string, condition: boolean): void => {
    if (!condition || unlocked.has(id)) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    unlocked.add(id);
    newlyUnlocked.push(def);
  };

  check('first_colony', ctx.islandsOwned >= 1);
  check('metropolis_50', ctx.inhabitants >= 50);
  check('trade_prince', ctx.gold >= 10_000);
  check('pirate_hunter', ctx.piratesSunk >= 2);
  check('cathedral_master', ctx.hasCompletedMonument);
  check('archipelago_lord', ctx.islandsOwned >= 3);
  check('peacemaker', ctx.hasAlliance);
  check('grand_admiral', ctx.hasShipOfTheLine || ctx.warshipCount >= 3);
  check('quest_master', ctx.completedQuests >= 3);
  check('fortress_builder', ctx.wallCount >= 6);

  return newlyUnlocked;
}
