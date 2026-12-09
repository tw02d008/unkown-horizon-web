import { BUILDINGS, RES } from './constants';
import type { ScenarioDef, ScenarioIndexEntry } from './types';

/**
 * Built-in German story campaign scenarios bundled directly in the client so they
 * work offline and without re-running asset ETL pipelines.
 */
export const BUILTIN_SCENARIOS: Readonly<Record<string, ScenarioDef>> = {
  'custom-pirate-cove': {
    id: 'custom-pirate-cove',
    name: '⚔ Piratenbucht befreien',
    description: 'Schütze deine Kolonie mit Kanonentürmen und Fregatten und vertreibe die Korsaren aus dem Archipel.',
    difficulty: 'medium',
    mapId: 'quattro',
    events: [
      {
        id: 'pc_start',
        conditions: [{ type: 'game_started', arguments: [] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel I: Die bedrohte Küste',
              message:
                'Schwarze Korsaren terrorisieren die Handelsrouten im Quattro-Archipel. Errichte zuerst dein Kontor und sichere die Grundversorgung.',
              task: 'Errichte ein Kontor, 1 Holzfäller und 1 Fischer.',
              paragraphs: [
                'Die Inselwelt ist fruchtbar, doch am Horizont lauern bereits die schwarzen Segel der Korsaren.',
              ],
            },
          },
        ],
      },
      {
        id: 'pc_base_ready',
        conditions: [
          { type: 'settlements_num_greater', arguments: [0] },
          { type: 'building_num_of_type_greater', arguments: [BUILDINGS.LUMBERJACK, 0] },
          { type: 'building_num_of_type_greater', arguments: [BUILDINGS.FISHER, 0] },
        ],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel II: Küstenverteidigung & Werft',
              message:
                'Deine Siedlung steht! Baue nun einen Bootsbauer an der Küste und befestige deinen Hafen mit einem Kanonenturm.',
              task: 'Baue 1 Bootsbauer und 1 Kanonenturm (ab Pioniere).',
              paragraphs: [
                'Nur mit eigener Werft und schlagkräftiger Artillerie kannst du den Korsaren die Stirn bieten.',
              ],
            },
          },
        ],
      },
      {
        id: 'pc_fortified',
        conditions: [
          { type: 'building_num_of_type_greater', arguments: [BUILDINGS.BOAT_BUILDER, 0] },
          { type: 'building_num_of_type_greater', arguments: [BUILDINGS.WOODEN_TOWER, 0] },
        ],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel III: Jagd auf die Korsaren',
              message:
                'Die Werft arbeitet auf Hochtouren und der Hafen ist gesichert! Rüste Kriegsschiffe aus und versenke 2 Piratenschiffe.',
              task: 'Versenke 2 Piratenschiffe im Archipel.',
              paragraphs: [
                'Tipp: Nutze Fregatten-Patrouillen oder locke Piraten in die Reichweite deiner Kanonentürme.',
              ],
            },
          },
        ],
      },
      {
        id: 'pc_win',
        conditions: [{ type: 'pirates_sunk_greater', arguments: [1] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Sieg: Die See ist frei!',
              message:
                'Die Schwarze Flotte wurde geschlagen. Die Händler des Archipels feiern deinen Namen in allen Häfen!',
              task: 'Mission erfolgreich abgeschlossen!',
              paragraphs: [],
            },
          },
          { type: 'win' },
        ],
      },
    ],
  },

  'custom-cathedral-race': {
    id: 'custom-cathedral-race',
    name: '⛪ Wettlauf zur Kathedrale',
    description: 'Führe deine Insel zu Wohlstand und vollende das monumentale Bauprojekt der Großen Kathedrale.',
    difficulty: 'hard',
    mapId: 'full-house',
    events: [
      {
        id: 'cr_start',
        conditions: [{ type: 'game_started', arguments: [] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel I: Fundament einer Metropole',
              message:
                'Der Gouverneur hat einen Wettbewerb ausgerufen: Wer zuerst die Große Kathedrale vollendet, regiert den gesamten Archipel.',
              task: 'Gründe deine Siedlung und erreiche mindestens 25 Einwohner.',
              paragraphs: [
                'Sorge frühzeitig für nachhaltige Forstwirtschaft, Ziegeleien und gute Zufriedenheit.',
              ],
            },
          },
        ],
      },
      {
        id: 'cr_town',
        conditions: [{ type: 'settlement_inhabitants_greater', arguments: [24] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel II: Grundsteinlegung',
              message:
                'Deine Stadt wächst rasant! Steige zur Bürger-Stufe auf und lege den Grundstein für die Große Kathedrale (4×4 Bauplatz).',
              task: 'Errichte die Große Kathedrale im Bürger-Baumenü.',
              paragraphs: [
                'Plane frühzeitig eine freie 4×4-Fläche im Herzen deiner Siedlung ein.',
              ],
            },
          },
        ],
      },
      {
        id: 'cr_foundation',
        conditions: [{ type: 'building_num_of_type_greater', arguments: [BUILDINGS.MONUMENT, 0] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel III: Das Kirchenschiff wächst',
              message:
                'Der Grundstein liegt! Sammle Ziegel, Werkzeuge, Textilien und Spirituosen, um alle 4 Bauabschnitte zu vollenden.',
              task: 'Baue die Große Kathedrale bis Phase IV (Vollendung) aus.',
              paragraphs: [
                'Jede Bauphase stärkt die Zufriedenheit deiner gesamten Insel.',
              ],
            },
          },
        ],
      },
      {
        id: 'cr_win',
        conditions: [{ type: 'monument_level_greater', arguments: [2] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Sieg: Die Große Kathedrale erstrahlt!',
              message:
                'Die Glocken hallen über den gesamten Archipel. Dein monumentales Meisterwerk geht in die Geschichte ein!',
              task: 'Mission erfolgreich abgeschlossen!',
              paragraphs: [],
            },
          },
          { type: 'win' },
        ],
      },
    ],
  },

  'custom-archipelago-famine': {
    id: 'custom-archipelago-famine',
    name: '🌾 Hungersnot im Archipel',
    description: 'Ein strenger Winter hat die Vorräte vernichtet. Baue eine blühende Nahrungsversorgung über zwei Inseln auf.',
    difficulty: 'easy',
    mapId: 'triple',
    events: [
      {
        id: 'af_start',
        conditions: [{ type: 'game_started', arguments: [] }],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel I: Erste Vorräte sichern',
              message:
                'Die Vorratskammern sind leer. Gründe rasch dein Kontor und errichte zwei Fischerhütten, um deine Matrosen vor dem Hunger zu bewahren.',
              task: 'Baue 1 Kontor und 2 Fischerhütten.',
              paragraphs: [],
            },
          },
        ],
      },
      {
        id: 'af_fishers',
        conditions: [
          { type: 'settlements_num_greater', arguments: [0] },
          { type: 'building_num_of_type_greater', arguments: [BUILDINGS.FISHER, 1] },
        ],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel II: Volle Speicher',
              message:
                'Die ersten Fänge sind eingetroffen! Lagere nun mindestens 25 Tonnen Nahrung ein und biete 18 Einwohnern ein Zuhause.',
              task: 'Lagere > 24 Nahrung und erreiche > 17 Einwohner.',
              paragraphs: [],
            },
          },
        ],
      },
      {
        id: 'af_stocked',
        conditions: [
          { type: 'settlement_res_stored_greater', arguments: [RES.FOOD, 24] },
          { type: 'settlement_inhabitants_greater', arguments: [17] },
        ],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Kapitel III: Neue fruchtbare Ufer',
              message:
                'Die erste Insel ist gerettet! Besiedle nun eine zweite Insel für frische Anbauflächen und erreiche 35 Einwohner insgesamt.',
              task: 'Besiedle 2 Inseln und erreiche > 34 Einwohner.',
              paragraphs: [
                'Lade 12 Bretter auf dein Schiff, segele zu einer fruchtbaren Nachbarinsel und errichte ein zweites Kontor.',
              ],
            },
          },
        ],
      },
      {
        id: 'af_win',
        conditions: [
          { type: 'settlements_num_greater', arguments: [1] },
          { type: 'settlement_inhabitants_greater', arguments: [34] },
        ],
        actions: [
          {
            type: 'logbook',
            page: {
              headline: 'Sieg: Der Archipel blüht auf!',
              message:
                'Die Hungersnot ist überwunden. Beide Inseln strotzen vor Leben und deine Speicher sind gut gefüllt!',
              task: 'Mission erfolgreich abgeschlossen!',
              paragraphs: [],
            },
          },
          { type: 'win' },
        ],
      },
    ],
  },
};

export const BUILTIN_SCENARIO_ENTRIES: readonly ScenarioIndexEntry[] = Object.values(
  BUILTIN_SCENARIOS,
).map((sc) => ({
  id: sc.id,
  name: sc.name,
  difficulty: sc.difficulty,
  mapId: sc.mapId,
  file: `builtin:${sc.id}`,
  description: sc.description,
}));
