# Unknown Horizons Web

Eine moderne, deterministische **TypeScript + PixiJS v8 + Web-Worker**-Portierung des Aufbauspiel-Klassikers **Unknown Horizons** direkt für den Browser.

## Architektur-Highlights
- **Isolierte Deterministische Simulation (`src/sim/`):** Läuft mit fixen `16 TPS` (`SeededPRNG` Mulberry32) im Web Worker — vollständig ohne PixiJS- oder DOM-Abhängigkeiten.
- **2.5D-Isometrischer WebGL/WebGPU-Renderer (`src/render/`):** PixiJS v8 + `@pixi/tilemap`, 4×90°-Kamerarotation, topologischer Multi-Tile Depth-Sorter und Zero-Allocation-Interpolation (`60 FPS` via `ViewSync`).
- **Vollständige Spielmechaniken:** 5+1 Bevölkerungsstufen (Matrosen bis Aristokraten), Produktionsketten, Marktkarren, Schifffahrt & Handelsrouten, KI-Gegner & Diplomatie, Seekampf & Kasernen-Landkampf, Katastrophen (Feuer & Pest), Kampagnen-Szenarien, Web Audio API, Taktikkarte (Minimap) und IndexedDB Save/Load.
- **Zero-Bloat Repository:** Weder das Upstream-Repo `./uh-original/` noch generierte Assets `./public/assets/` werden in Git versioniert; alle Grafiken, Karten, Szenarien und Audiodateien entstehen reproduzierbar durch die ETL-Skripte.

## Lokales Setup

**Voraussetzung:** **Node.js 24 LTS** (`>= 24.0.0`) und npm (oder kompatibler Paketmanager).

1. **Abhängigkeiten installieren:**
   ```bash
   npm install
   ```

2. **Original-Daten klonen & Assets generieren (ETL-Pipeline):**
   ```bash
   git clone --depth 1 https://github.com/unknown-horizons/unknown-horizons.git uh-original
   npm run build:data
   npm run build:assets
   ```

3. **Entwicklungsserver starten:**
   ```bash
   npm run dev
   ```

4. **Qualitätsprüfungen & Cloudflare-Build lokal testen:**
   ```bash
   npm run typecheck
   npm test
   npm run build
   npm run verify:cf-limits
   ```

## Deployment (Cloudflare Pages)
Das Projekt wird automatisch über [.github/workflows/deploy-cloudflare.yml](./.github/workflows/deploy-cloudflare.yml) auf **Cloudflare Pages** gebaut und per Wrangler hochgeladen. Konfiguration und Security-Header (`COOP`/`COEP` für `SharedArrayBuffer`) liegen in [`wrangler.toml`](./wrangler.toml) und [`public/_headers`](./public/_headers).

## Lizenz & Attribution
- **Quellcode:** GNU General Public License v2.0 (`GPL-2.0-only`) — siehe [LICENSE](./LICENSE).
- **Grafiken, Karten, Sounds & Spieldaten:** Creative Commons Attribution-ShareAlike 3.0 (`CC-BY-SA 3.0`) vom **Unknown Horizons Team** — siehe [ATTRIBUTION.md](./ATTRIBUTION.md).
