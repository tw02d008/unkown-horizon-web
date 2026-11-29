import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import type {
  AudioManifest,
  ScenarioActionDef,
  ScenarioConditionDef,
  ScenarioDef,
  ScenarioEventDef,
  ScenarioIndexEntry,
  ScenarioLogbookPage,
} from '../src/shared/types.ts';
import { isRecord } from '../src/shared/guards.ts';
import { resolveGameTokens } from './uh-token-resolver.ts';

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function parseLogbookPage(rawArgs: unknown): ScenarioLogbookPage {
  let headline = '';
  let message = '';
  let task = '';
  const paragraphs: string[] = [];

  if (Array.isArray(rawArgs)) {
    for (const item of rawArgs) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed) {
          paragraphs.push(trimmed);
          if (!task && (trimmed.startsWith('Aufgabe:') || trimmed.startsWith('Task:'))) {
            task = trimmed;
          }
        }
      } else if (Array.isArray(item) && item.length >= 2) {
        const tag = String(item[0]);
        const val = String(item[1]).trim();
        if (tag === 'Headline' && !headline) headline = val;
        else if (tag === 'Message' && !message) message = val;
        else if (tag === 'BoldLabel' && val) task = val;
      }
    }
  }

  if (!message && paragraphs.length > 0) message = paragraphs[0] ?? '';
  if (!headline) headline = 'Kapitänslogbuch';
  return { headline, message, task, paragraphs };
}

function parseScenarioFile(
  filePath: string,
  id: string,
  name: string,
): ScenarioDef | null {
  if (!fs.existsSync(filePath)) return null;
  const parsed = yaml.load(fs.readFileSync(filePath, 'utf8'));
  if (!isRecord(parsed)) return null;

  const resolved = resolveGameTokens(parsed);
  if (!isRecord(resolved)) return null;

  const meta = isRecord(resolved['metadata']) ? resolved['metadata'] : {};
  const rawMap = typeof meta['mapfile'] === 'string' ? meta['mapfile'] : 'development.sqlite';
  const mapId = rawMap.replace(/\.sqlite$/i, '');
  const difficulty = typeof meta['difficulty'] === 'string' ? meta['difficulty'] : 'leicht';
  const description = typeof meta['description'] === 'string' ? meta['description'].trim() : '';

  const rawEvents = Array.isArray(resolved['events']) ? resolved['events'] : [];
  const events: ScenarioEventDef[] = [];

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    if (!isRecord(ev)) continue;

    const conditions: ScenarioConditionDef[] = [];
    if (Array.isArray(ev['conditions'])) {
      for (const c of ev['conditions']) {
        if (!isRecord(c) || typeof c['type'] !== 'string') continue;
        const argsRaw = Array.isArray(c['arguments']) ? c['arguments'] : [];
        const args = argsRaw.filter((a): a is number | string => typeof a === 'number' || typeof a === 'string');
        conditions.push({ type: c['type'], arguments: args });
      }
    }

    const actions: ScenarioActionDef[] = [];
    if (Array.isArray(ev['actions'])) {
      for (const a of ev['actions']) {
        if (!isRecord(a) || typeof a['type'] !== 'string') continue;
        if (a['type'] === 'logbook') {
          actions.push({ type: 'logbook', page: parseLogbookPage(a['arguments']) });
        } else if (a['type'] === 'set_var' && Array.isArray(a['arguments']) && a['arguments'].length >= 2) {
          actions.push({
            type: 'set_var',
            varName: String(a['arguments'][0]),
            varValue: Number(a['arguments'][1]) || 0,
          });
        } else if (a['type'] === 'win' || a['type'] === 'lose') {
          actions.push({ type: a['type'] });
        }
      }
    }

    if (conditions.length > 0 && actions.length > 0) {
      events.push({ id: `${id}-ev-${i}`, conditions, actions });
    }
  }

  return { id, name, description, difficulty, mapId, events };
}

export function exportAudioAndScenarios(contentDir: string, outDir: string): {
  audioFiles: number;
  scenarios: number;
} {
  // 1. Export .ogg Audio files & manifest
  const audioSrcDir = path.join(contentDir, 'audio');
  const audioOutDir = path.join(outDir, 'audio');
  ensureDir(path.join(audioOutDir, 'music'));
  ensureDir(path.join(audioOutDir, 'sounds', 'events', 'scenario'));

  const calm: string[] = [];
  const combat: string[] = [];
  const menu: string[] = [];
  const sounds: Record<string, string> = {};
  let copiedCount = 0;

  const musicSrc = path.join(audioSrcDir, 'music');
  const combatNames = new Set(['battle.ogg', 'seafight.ogg', 'beware_the_ships_kobold.ogg']);
  if (fs.existsSync(musicSrc)) {
    for (const ent of fs.readdirSync(musicSrc, { withFileTypes: true })) {
      if (ent.isDirectory() && ent.name === 'menu') {
        const menuDir = path.join(musicSrc, 'menu');
        ensureDir(path.join(audioOutDir, 'music', 'menu'));
        for (const f of fs.readdirSync(menuDir)) {
          if (!f.endsWith('.ogg')) continue;
          fs.copyFileSync(path.join(menuDir, f), path.join(audioOutDir, 'music', 'menu', f));
          menu.push(`assets/audio/music/menu/${f}`);
          copiedCount++;
        }
      } else if (ent.isFile() && ent.name.endsWith('.ogg')) {
        fs.copyFileSync(path.join(musicSrc, ent.name), path.join(audioOutDir, 'music', ent.name));
        const rel = `assets/audio/music/${ent.name}`;
        if (combatNames.has(ent.name)) combat.push(rel);
        else calm.push(rel);
        copiedCount++;
      }
    }
  }

  const soundsSrc = path.join(audioSrcDir, 'sounds');
  const walkSounds = (dir: string, relPrefix: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        ensureDir(path.join(audioOutDir, 'sounds', relPrefix, ent.name));
        walkSounds(full, relPrefix ? `${relPrefix}/${ent.name}` : ent.name);
      } else if (ent.name.endsWith('.ogg')) {
        const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        fs.copyFileSync(full, path.join(audioOutDir, 'sounds', rel));
        const key = rel.replace(/\.ogg$/, '').replace(/\//g, '_');
        sounds[key] = `assets/audio/sounds/${rel}`;
        copiedCount++;
      }
    }
  };
  walkSounds(soundsSrc, '');

  const audioManifest: AudioManifest = {
    version: '1.0.0',
    music: { calm: calm.sort(), combat: combat.sort(), menu: menu.sort() },
    sounds,
  };
  fs.writeFileSync(path.join(audioOutDir, 'manifest.json'), JSON.stringify(audioManifest, null, 2));

  // 2. Export Scenario JSON files
  const scenariosSrc = path.join(contentDir, 'scenarios');
  const scenariosOut = path.join(outDir, 'scenarios');
  ensureDir(scenariosOut);

  const candidates: Array<{ file: string; id: string; name: string }> = [
    { file: 'tutorial_de.yaml', id: 'tutorial', name: 'Einführung (Tutorial)' },
    { file: 'The_Unknown_de.yaml', id: 'the-unknown', name: 'Die Unbekannte Insel (Kampagne)' },
  ];

  const scenarioIndex: ScenarioIndexEntry[] = [];
  for (const c of candidates) {
    const parsed = parseScenarioFile(path.join(scenariosSrc, c.file), c.id, c.name);
    if (!parsed) continue;
    const outFile = `${c.id}.json`;
    fs.writeFileSync(path.join(scenariosOut, outFile), JSON.stringify(parsed, null, 2));
    scenarioIndex.push({
      id: parsed.id,
      name: parsed.name,
      difficulty: parsed.difficulty,
      mapId: parsed.mapId,
      file: `assets/scenarios/${outFile}`,
      description: parsed.description,
    });
  }

  fs.writeFileSync(path.join(scenariosOut, 'index.json'), JSON.stringify(scenarioIndex, null, 2));

  return { audioFiles: copiedCount, scenarios: scenarioIndex.length };
}
