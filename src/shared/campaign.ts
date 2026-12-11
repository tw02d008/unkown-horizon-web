import { BUILDINGS, RES } from './constants';
import type { DifficultyLevel, MatchSettings, ScenarioDef, ScenarioIndexEntry } from './types';

export type CampaignMedal = 'none' | 'bronze' | 'silver' | 'gold';

export interface CampaignChapterMeta {
  readonly id: string;
  readonly chapterNumber: number;
  readonly romanNumeral: string;
  readonly title: string;
  readonly subtitle: string;
  readonly speakerIcon: string;
  readonly speakerName: string;
  readonly storyBlurb: string;
  readonly mapId: string;
  readonly difficulty: DifficultyLevel;
  readonly matchSettings: MatchSettings;
  readonly goldTimeSec: number;
  readonly silverTimeSec: number;
  readonly scenario: ScenarioDef;
}

export interface CampaignChapterRecord {
  readonly completed: boolean;
  readonly bestTimeSec: number;
  readonly medal: CampaignMedal;
  readonly completedAtIso: string;
}

export type CampaignProgressMap = Record<string, CampaignChapterRecord>;

const CAMPAIGN_STORAGE_KEY = 'uh-web-campaign-progress-v1';

/**
 * 4-chapter German Story Campaign ("Chroniken des Archipels") with distinct characters,
 * tailored starting conditions, escalating challenges, and Bronze/Silver/Gold time medals.
 */
export const CAMPAIGN_CHAPTERS: readonly CampaignChapterMeta[] = [
  {
    id: 'campaign-ch1',
    chapterNumber: 1,
    romanNumeral: 'I',
    title: 'Schiffbruch & Erster Hafen',
    subtitle: 'Dreier-Archipel · Koloniegründung & Pioniere',
    speakerIcon: '👑',
    speakerName: 'Gouverneurin Clara',
    storyBlurb:
      'Nach einem schweren Herbststurm strandet deine Expedition im Dreier-Archipel. Gründe deinen ersten sicheren Hafen und führe deine Matrosen bis zur Pionier-Stufe.',
    mapId: 'triple',
    difficulty: 'relaxed',
    matchSettings: {
      aiCount: 0,
      enablePirates: false,
      enableDisasters: false,
      enableFogOfWar: false,
      startResources: 'abundant',
    },
    goldTimeSec: 8 * 60,
    silverTimeSec: 15 * 60,
    scenario: {
      id: 'campaign-ch1',
      name: '📜 Kapitel I: Schiffbruch & Erster Hafen',
      description:
        'Gründe nach dem Sturm deinen ersten Hafen im Dreier-Archipel und führe deine Siedler zur Pionier-Stufe.',
      difficulty: 'easy',
      mapId: 'triple',
      events: [
        {
          id: 'ch1_start',
          conditions: [{ type: 'game_started', arguments: [] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '👑 Gouverneurin Clara — Kapitel I: Land in Sicht!',
                message:
                  '„Der Sturm hat unsere Flotte zerstreut, doch diese Bucht ist geschützt. Errichte ein Kontor an der Küste und sichere sofort Holz und Fisch für unsere Mannschaft!“',
                task: 'Baue 1 Kontor, 1 Holzfäller und 1 Fischerhütte.',
                paragraphs: [
                  'Verbinde deine Betriebe mit Wegen zum Kontor oder Marktplatz, damit die Marktkarren Waren abholen können.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch1_supply',
          conditions: [
            { type: 'settlements_num_greater', arguments: [0] },
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.LUMBERJACK, 0] },
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.FISHER, 0] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '👑 Gouverneurin Clara — Ein Dorf entsteht',
                message:
                  '„Hervorragend! Die ersten Vorräte füllen den Speicher. Nun brauchen unsere Matrosen ein Dach über dem Kopf. Baue mindestens 4 Wohnhäuser in Reichweite des Hauptplatzes.“',
                task: 'Baue mindestens 4 Wohnhäuser und erreiche 12 Einwohner.',
                paragraphs: [
                  'Tipp: Ein Hauptplatz vergrößert dein Siedlungsgebiet und versorgt die umliegenden Häuser mit Gemeinschaft.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch1_village',
          conditions: [
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.RESIDENTIAL, 3] },
            { type: 'settlement_inhabitants_greater', arguments: [11] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '👑 Gouverneurin Clara — Aufstieg zu den Pionieren',
                message:
                  '„Unser Hafen wächst prächtig! Steigere die Zufriedenheit deiner Bewohner, damit mindestens ein Haus zur Pionier-Stufe aufsteigt, und lagere 15 Bretter für den weiteren Ausbau ein.“',
                task: 'Erreiche mindestens 1 Pionier-Haus und lagere > 14 Bretter ein.',
                paragraphs: [
                  'Pioniere schalten Ziegeleien, Schafsfarmen und die Werft frei.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch1_win',
          conditions: [
            { type: 'settler_level_greater', arguments: [0] },
            { type: 'settlement_res_stored_greater', arguments: [RES.BOARDS, 14] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🏆 Kapitel I gemeistert — Der erste Hafen floriert!',
                message:
                  '„Die Glocken unserer neuen Kolonie erklingen über der Bucht. Die Chronik des Archipels hat begonnen — schon bald ruft Händler Vasco zu neuen Ufern!“',
                task: 'Kapitel I abgeschlossen! Weiter zu Kapitel II.',
                paragraphs: [],
              },
            },
            { type: 'win' },
          ],
        },
      ],
    },
  },
  {
    id: 'campaign-ch2',
    chapterNumber: 2,
    romanNumeral: 'II',
    title: 'Die Gewürzblockade',
    subtitle: 'Quattro-Archipel · Expansion & Handelsimperium',
    speakerIcon: '🧭',
    speakerName: 'Händler Vasco',
    storyBlurb:
      'Rivale Vasco dominiert die Seewege des Quattro-Archipels. Besiedle eine zweite Insel, baue stabile Handelsrouten auf und fülle deine Schatzkammer auf 4.500 Gold.',
    mapId: 'quattro',
    difficulty: 'normal',
    matchSettings: {
      aiCount: 1,
      enablePirates: true,
      enableDisasters: true,
      enableFogOfWar: true,
      startResources: 'standard',
    },
    goldTimeSec: 14 * 60,
    silverTimeSec: 24 * 60,
    scenario: {
      id: 'campaign-ch2',
      name: '📜 Kapitel II: Die Gewürzblockade',
      description:
        'Durchbrich die Handelsdominanz im Quattro-Archipel durch eine zweite Kolonie und eine florierende Schatzkammer.',
      difficulty: 'medium',
      mapId: 'quattro',
      events: [
        {
          id: 'ch2_start',
          conditions: [{ type: 'game_started', arguments: [] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🧭 Händler Vasco — Kapitel II: Kampf um die Märkte',
                message:
                  '„Willkommen im Quattro-Archipel! Nur wer mehrere Inseln verbindet und seine Kassen klug füllt, wird hier bestehen. Errichte zuerst eine tragfähige Basis mit mindestens 15 Einwohnern.“',
                task: 'Gründe deine erste Siedlung und erreiche > 14 Einwohner.',
                paragraphs: [
                  'Achte auf Weltereignisse in der oberen Leiste: Ein Gewürzboom oder Hansekonvoi verdoppelt kurzzeitig deine Handelserlöse!',
                ],
              },
            },
          ],
        },
        {
          id: 'ch2_base',
          conditions: [
            { type: 'settlements_num_greater', arguments: [0] },
            { type: 'settlement_inhabitants_greater', arguments: [14] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🧭 Händler Vasco — Neue Ufer sichern',
                message:
                  '„Deine erste Insel steht fest. Lade nun Bretter auf dein Schiff, erkunde den Nebel des Krieges und gründe ein zweites Kontor auf einer fruchtbaren Nachbarinsel!“',
                task: 'Besiedle mindestens 2 Inseln mit eigenem Kontor.',
                paragraphs: [
                  'Tipp: Wähle eine Insel-Spezialisierung (Handelshafen oder Kornkammer) im Insel-Inspektor, um deine Erträge zu steigern.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch2_second_island',
          conditions: [{ type: 'settlements_num_greater', arguments: [1] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🧭 Händler Vasco — Das goldene Monopol',
                message:
                  '„Zwei Häfen unter deiner Flagge! Verbinde sie per automatischer Handelsroute, handle mit dem Freihändler und erreiche 4.500 Gold bei positiver Bilanz sowie 30 Einwohnern.“',
                task: 'Erreiche 4.500 Gold, positive Bilanz (> 0 G/Min) und > 29 Einwohner.',
                paragraphs: [],
              },
            },
          ],
        },
        {
          id: 'ch2_win',
          conditions: [
            { type: 'settlements_num_greater', arguments: [1] },
            { type: 'gold_greater', arguments: [4499] },
            { type: 'player_balance_greater', arguments: [0] },
            { type: 'settlement_inhabitants_greater', arguments: [29] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🏆 Kapitel II gemeistert — Die Gewürzroute ist offen!',
                message:
                  '„Deine Handelsschiffe beherrschen das Meer! Doch am fernen Horizont weht bereits die schwarze Flagge der Korsaren-Festung…“',
                task: 'Kapitel II abgeschlossen! Weiter zu Kapitel III.',
                paragraphs: [],
              },
            },
            { type: 'win' },
          ],
        },
      ],
    },
  },
  {
    id: 'campaign-ch3',
    chapterNumber: 3,
    romanNumeral: 'III',
    title: 'Korsarenjagd & Küstenfestung',
    subtitle: 'Quattro-Archipel · Werft, Küstenbatterie & Seekrieg',
    speakerIcon: '⚓',
    speakerName: 'Admiral Falk',
    storyBlurb:
      'Korsarenkönig Krake hat eine Festung im Archipel errichtet und plündert Handelsrouten. Errichte eine Werft, schwere Küstenartillerie und zerschlage die Schwarze Flotte.',
    mapId: 'quattro',
    difficulty: 'normal',
    matchSettings: {
      aiCount: 1,
      enablePirates: true,
      enableDisasters: true,
      enableFogOfWar: true,
      startResources: 'standard',
    },
    goldTimeSec: 16 * 60,
    silverTimeSec: 26 * 60,
    scenario: {
      id: 'campaign-ch3',
      name: '📜 Kapitel III: Korsarenjagd & Küstenfestung',
      description:
        'Befestige deine Küste mit schwerer Artillerie, baue eine Kriegsflotte auf und versenke die Korsaren des Archipels.',
      difficulty: 'medium',
      mapId: 'quattro',
      events: [
        {
          id: 'ch3_start',
          conditions: [{ type: 'game_started', arguments: [] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⚓ Admiral Falk — Kapitel III: Alarm an der Küste!',
                message:
                  '„Korsarenkönig Krake bedroht unsere Schifffahrt! Gründe rasch deine Kolonie, baue einen Bootsbauer für Kriegsschiffe und sichere deinen Hafen mit einem Kanonenturm.“',
                task: 'Baue 1 Kontor, 1 Bootsbauer und 1 Kanonenturm.',
                paragraphs: [
                  'Tipp: Bis deine Flotte kampfbereit ist, kannst du im Diplomatie-Menü für 350 G vorübergehend Schutzgeld an die Piraten zahlen.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch3_harbor_armed',
          conditions: [
            { type: 'settlements_num_greater', arguments: [0] },
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.BOAT_BUILDER, 0] },
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.WOODEN_TOWER, 0] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⚓ Admiral Falk — Schwere Küstenbatterie',
                message:
                  '„Die Werft liefert erste Schiffe! Steige nun zu den Siedlern auf und errichte eine schwere Küstenbatterie direkt am Strand, um deine Bucht uneinnehmbar zu machen.“',
                task: 'Errichte 1 Küstenbatterie an deiner Küste (ab Siedler-Stufe).',
                paragraphs: [
                  'Die Küstenbatterie besitzt enorme Reichweite (11 Felder) und schlägt mit 36 Schaden pro Salve zu.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch3_battery_ready',
          conditions: [{ type: 'building_num_of_type_greater', arguments: [BUILDINGS.COASTAL_BATTERY, 0] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⚓ Admiral Falk — Jagd auf die Schwarze Flotte!',
                message:
                  '„Unsere Küstenbatterie ist feuerbereit! Lass deine Fregatten mit Rückenwind auslaufen und versenke mindestens 2 Piratenschiffe (oder stürme sogar ihre Korsaren-Festung für +1.500 G)!“',
                task: 'Versenke mindestens 2 Piratenschiffe im Archipel.',
                paragraphs: [],
              },
            },
          ],
        },
        {
          id: 'ch3_win',
          conditions: [
            { type: 'building_num_of_type_greater', arguments: [BUILDINGS.COASTAL_BATTERY, 0] },
            { type: 'pirates_sunk_greater', arguments: [1] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '🏆 Kapitel III gemeistert — Sieg über die Korsaren!',
                message:
                  '„Die Schwarze Flotte ist gebrochen und die Seewege sind sicher. Nun wartet die größte Herausforderung: das Monument der Sieben Inseln!“',
                task: 'Kapitel III abgeschlossen! Weiter zum Finale (Kapitel IV).',
                paragraphs: [],
              },
            },
            { type: 'win' },
          ],
        },
      ],
    },
  },
  {
    id: 'campaign-ch4',
    chapterNumber: 4,
    romanNumeral: 'IV',
    title: 'Kathedrale der Sieben Inseln',
    subtitle: 'Großes Archipel · Finale & Monumentalbau',
    speakerIcon: '⛪',
    speakerName: 'Gouverneurin Clara',
    storyBlurb:
      'Das große Finale der Chronik! Behaupte dich gegen zwei rivalisierende Seemächte im Großen Archipel und vollende die Große Kathedrale als Krönung deines Reiches.',
    mapId: 'full-house',
    difficulty: 'hard',
    matchSettings: {
      aiCount: 2,
      enablePirates: true,
      enableDisasters: true,
      enableFogOfWar: true,
      startResources: 'standard',
    },
    goldTimeSec: 24 * 60,
    silverTimeSec: 38 * 60,
    scenario: {
      id: 'campaign-ch4',
      name: '📜 Kapitel IV: Kathedrale der Sieben Inseln',
      description:
        'Errichte ein blühendes Inselreich im Großen Archipel und vollende alle Bauabschnitte der Großen Kathedrale.',
      difficulty: 'hard',
      mapId: 'full-house',
      events: [
        {
          id: 'ch4_start',
          conditions: [{ type: 'game_started', arguments: [] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⛪ Gouverneurin Clara — Kapitel IV: Das Große Finale',
                message:
                  '„Zwei mächtige Rivalen erheben Anspruch auf das Große Archipel. Zeige wahre Staatskunst: Besiedle mindestens 2 Inseln und führe dein Reich auf 35 Einwohner.“',
                task: 'Besiedle 2 Inseln und erreiche > 34 Einwohner.',
                paragraphs: [
                  'Nutze Übersee-Expeditionen für legendäre Items und sichere deine Produktionsketten frühzeitig ab.',
                ],
              },
            },
          ],
        },
        {
          id: 'ch4_empire',
          conditions: [
            { type: 'settlements_num_greater', arguments: [1] },
            { type: 'settlement_inhabitants_greater', arguments: [34] },
          ],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⛪ Gouverneurin Clara — Der Grundstein',
                message:
                  '„Dein Inselreich blüht! Erreiche die Bürger-Stufe und lege auf einem freien 4×4-Platz im Herzen deiner Hauptstadt den Grundstein für die Große Kathedrale.“',
                task: 'Errichte die Große Kathedrale (Bürger-Baumenü).',
                paragraphs: [],
              },
            },
          ],
        },
        {
          id: 'ch4_foundation',
          conditions: [{ type: 'building_num_of_type_greater', arguments: [BUILDINGS.MONUMENT, 0] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '⛪ Gouverneurin Clara — Empor zu den Wolken!',
                message:
                  '„Der Grundstein ist gelegt! Liefere nun Ziegel, Werkzeuge, Textilien und Spirituosen, um alle Bauphasen bis zur Vollendung der Großen Kathedrale abzuschließen.“',
                task: 'Vollende die Große Kathedrale (Bauphase IV).',
                paragraphs: [],
              },
            },
          ],
        },
        {
          id: 'ch4_win',
          conditions: [{ type: 'monument_level_greater', arguments: [2] }],
          actions: [
            {
              type: 'logbook',
              page: {
                headline: '👑 Chronik des Archipels vollendet!',
                message:
                  '„Die Glocken der Großen Kathedrale hallen über alle sieben Inseln! Dein Name wird in den Geschichtsbüchern von Unknown Horizons für immer unvergessen bleiben.“',
                task: 'Alle 4 Kapitel der Story-Kampagne erfolgreich abgeschlossen!',
                paragraphs: [],
              },
            },
            { type: 'win' },
          ],
        },
      ],
    },
  },
];

export const CAMPAIGN_SCENARIOS: Readonly<Record<string, ScenarioDef>> = Object.fromEntries(
  CAMPAIGN_CHAPTERS.map((ch) => [ch.id, ch.scenario]),
);

export const CAMPAIGN_SCENARIO_ENTRIES: readonly ScenarioIndexEntry[] = CAMPAIGN_CHAPTERS.map((ch) => ({
  id: ch.id,
  name: ch.scenario.name,
  description: ch.scenario.description,
  difficulty: ch.scenario.difficulty,
  mapId: ch.mapId,
  file: `campaign/${ch.id}`,
}));

export function getCampaignChapter(scenarioId: string): CampaignChapterMeta | undefined {
  return CAMPAIGN_CHAPTERS.find((c) => c.id === scenarioId);
}

export function getNextCampaignChapter(scenarioId: string): CampaignChapterMeta | undefined {
  const idx = CAMPAIGN_CHAPTERS.findIndex((c) => c.id === scenarioId);
  if (idx < 0 || idx + 1 >= CAMPAIGN_CHAPTERS.length) return undefined;
  return CAMPAIGN_CHAPTERS[idx + 1];
}

export function computeCampaignMedal(chapterId: string, elapsedSeconds: number): CampaignMedal {
  const ch = getCampaignChapter(chapterId);
  if (!ch) return 'none';
  const sec = Math.max(0, elapsedSeconds);
  if (sec <= ch.goldTimeSec) return 'gold';
  if (sec <= ch.silverTimeSec) return 'silver';
  return 'bronze';
}

export function medalRank(medal: CampaignMedal): number {
  switch (medal) {
    case 'gold':
      return 3;
    case 'silver':
      return 2;
    case 'bronze':
      return 1;
    default:
      return 0;
  }
}

export function formatMedalDe(medal: CampaignMedal): string {
  switch (medal) {
    case 'gold':
      return '🥇 Gold';
    case 'silver':
      return '🥈 Silber';
    case 'bronze':
      return '🥉 Bronze';
    default:
      return '○ Offen';
  }
}

export function formatCampaignDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toString().padStart(2, '0')} Min.`;
}

export function loadCampaignProgress(): CampaignProgressMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as CampaignProgressMap;
  } catch {
    return {};
  }
}

export function recordCampaignCompletion(chapterId: string, elapsedSeconds: number): CampaignChapterRecord | null {
  const ch = getCampaignChapter(chapterId);
  if (!ch) return null;
  const sec = Math.max(1, Math.floor(elapsedSeconds));
  const newMedal = computeCampaignMedal(chapterId, sec);
  const map = loadCampaignProgress();
  const prev = map[chapterId];
  const bestTimeSec = prev ? Math.min(prev.bestTimeSec, sec) : sec;
  const bestMedal = prev && medalRank(prev.medal) > medalRank(newMedal) ? prev.medal : newMedal;
  const record: CampaignChapterRecord = {
    completed: true,
    bestTimeSec,
    medal: bestMedal,
    completedAtIso: new Date().toISOString(),
  };
  map[chapterId] = record;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore private-browsing storage quota errors
  }
  return record;
}
