# Unknown Horizons Web — Projekt-Dokumentation

> Lebendes Architektur-, Status- und Wissensdokument für die TypeScript + PixiJS v8 Portierung von **Unknown Horizons**.

---

## 1. Aktueller Status

- **Aktiver Stand:** Meilenstein 13 abgeschlossen ✅ — bereit für **Meilenstein 14 (Deterministischer WebRTC-Lockstep-Multiplayer)**
- **Abgeschlossen:** Meilenstein 1–9, QoL-Politur, Meilensteine 10–13 (Gebäude-Beschuss, Pest & Arzt, Kontor-Handelslimits, Tier 5 Aristokraten + Kaserne & Landkampf)
- **Letzte Verifikation:** `tsc --noEmit` (0 Fehler), Vitest (`39/39` Tests über 17 Testsuiten grün), `vite build` + `verify:cf-limits` sauber, Live-Browser-Checks für 2×-HD-Atlanten (`4096×4096`), Smooth-Ship-Heading, GLSL-Wasser-Shader mit Küstentiefe/Brandung, Wolkenschatten, Hafen-Glow und `#graphics-quality`-Toggle (`Hoch` ↔ `Niedrig`, `0` Konsolen-/WebGL-Fehler).
- **Nächster Schritt:** Meilenstein 14 — Deterministischer WebRTC-Lockstep-Multiplayer.

---

## 2. Erledigte Arbeiten

### Meilenstein 1: Repository-Setup & ETL-Pipeline (Abgeschlossen)
- **Original-Quellen:** `https://github.com/unknown-horizons/unknown-horizons.git` per `--depth 1` nach `./uh-original/` geklont und in `.gitignore` eingetragen.
- **Lizenz-Compliance:** `LICENSE` (`GPL-2.0-only`) und `ATTRIBUTION.md` (`CC-BY-SA 3.0`) angelegt.
- **Projekt-Setup:** Vite 6, TypeScript 5 (`strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`), PixiJS v8 (`pixi.js`), `pixi-viewport` v6, `@pixi/tilemap` v5, Vitest, `tsx`.
- **ETL-Skripte (`scripts/`):**
  - `npm run build:data` (`scripts/build-data.ts`): Liest `game.sql`, `balance.sql`, alle Gebäude-/Einheiten-YAMLs, Build-Menüs sowie `as_*`/`ts_*`-Sets (inkl. gespiegelter Straßen-Aktionen) ein und erzeugt `public/assets/game-data.json` (**63 Gebäude, 16 Einheiten, 159 Actionsets, 12 Tilesets**). Konvertiert zudem alle **9 `.sqlite`-Maps** nach `public/assets/maps/` samt `index.json`.
  - `npm run build:assets` (`scripts/build-assets.ts`): Packt alle PNGs aus `uh-original/content/gfx/` kategorisiert in **36** 2048×2048 Texture-Atlanten unter `public/assets/atlases/` samt `manifest.json` und injiziert Pixel-exakte PixiJS-v8-`anchor`-Werte.
- **Simulations-Basis (`src/sim/`):** Deterministischer Mulberry32-PRNG (`SeededPRNG`), `EventBus`, `SimLoop` (16 TPS) und Web-Worker-Entry (`src/sim/worker.ts`) ohne jegliche Pixi-/DOM-Abhängigkeiten.

### Meilenstein 2: Isometrischer Map-Renderer & Kamera (Abgeschlossen)
- `src/render/iso/IsoMath.ts`, `DepthSort.ts`, `AssetLoader.ts`, `CameraController.ts`, `MapRenderer.ts`, `Layers.ts` (6-Layer-Stage + `@pixi/tilemap`), `NatureGenerator.ts` und HUD-Kartenwechsel/`Q`/`E`-Rotation.

### Meilenstein 3: Grid-System, Baumodus & Straßen-Pathfinding (Abgeschlossen)
- **Protokoll & Worker-Brücke (`src/shared/types.ts`, `src/sim/worker.ts`):** Vollständige Command-/Diff-Kommunikation (`INIT`, `PLACE_BUILDING`, `PLACE_ROAD_LINE`, `DEMOLISH`, `FIND_ROAD_PATH` → `READY`, `STATE_DIFF`, `BUILD_REJECTED`, `PATH_RESULT`, `TICK_ACK`).
- **Simulations-Grid & Validierung (`src/sim/world/Grid.ts`, `BuildValidator.ts`, `SimWorld.ts`, `RoadBitmask.ts`):**
  - Autoritative Grid-Matrizen (`constructible`, `coastline`, `settlementOwner`, `buildingAt`, `roadMask`), Ressourcenverwaltung (`30000` Gold, `30` Holz/Werkzeug/Nahrung Startbestand) und Siedlungsradius-Übernahme durch Kontor (`radius = 24`).
  - Küsten-/Insel-/Siedlungsvalidierung, automatisches Abräumen von Bäumen/Ambient (`tearIds`), Abriss-Logik (`NOT_TEARABLE` für Kontor/Berge/Vorkommen) sowie Nachbar-Bitmasken (`a..h`, `single`) für Straßen.
- **A\*-Pathfinding (`src/sim/pathfinding/AStar.ts`):** Typisierte `RoadPathfinder`-Klasse mit minimal-abbiegendem `findRoadLine` (Straßen-Drag) und kürzester Pfadsuche `findRoadPath` auf dem gebauten Straßennetz.
- **Bauvorschau-Ghost & DOM-UI (`src/render/BuildPreview.ts`, `WorldMirror.ts`, `MapRenderer.ts`, `src/ui/BuildMenu.ts`, `ResourceBar.ts`, `src/main.ts`):**
  - 60-FPS-Bauvorschau (grün/rot getönter Gebäude-Ghost, Footprint-Polygon, Einflussradius-Ellipse, Straßen-Drag-Vorschau und Cyan-A*-Pfad-Overlay); Straßen auf dem `decal`-Layer, Gebäude im `entity`-Layer.
  - DOM-Ressourcenleiste + Baumenü für Kontor, Weg (Drag), Holzfäller, Wohnhaus, Abriss, A*-Pfadtest und Gebäudedrehung (`R`).
- **Tests:** `tests/build-system.test.ts` und `tests/astar.test.ts` ergänzen die bestehende Suite auf 7 Dateien / 17 Tests.

### Meilenstein 4: Wirtschaftskreislauf & Marktkarren (Abgeschlossen)
- **Kompaktes Unit-Protokoll (`src/shared/constants.ts`, `src/shared/types.ts`):** `UNIT_SNAPSHOT` überträgt bewegliche Einheiten als `Float32Array` (`UNIT_STRIDE = 7`: `id, unitTypeId, x, y, facingDeg, actionCode, carryFlag`) per Zero-Copy-Transferable vom Worker zum Renderer.
- **Lager & Produktion (`src/sim/economy/Storage.ts`, `Production.ts`):**
  - `SlotStorage` (Gebäude-Slots) und `SettlementInventory` (Kontor/Lager/Marktplatz-Pool).
  - Produktionszyklen mit Eingangs-/Ausgangslagern und Timern bei 16 TPS: Baum-Nachwuchs (`120s`), Holzfäller (`2 TREES -> 1 BOARDS` in `15s`), Fischer (`1 FOOD` in `10s`, Küstenvalidierung in `BuildValidator.ts`).
  - Wohnhaus-Bedürfnisse (`FOOD` & `COMMUNITY` im Einzugsradius), Zufriedenheit (`50 -> 70+` Wachstum, `>= 80` Aufstieg), automatischer Aufstieg **Matrosen → Pioniere** (`-3 Bretter`, Upgrade auf `as_hut*`) und periodische Steuereinnahmen (`30s`).
- **Marktkarren & Träger (`src/sim/entities/UnitEntity.ts`, `src/sim/economy/CollectorManager.ts`):**
  - `STORAGE_COLLECTOR` (Marktkarren `as_carrier0`), `LUMBERJACK_COLLECTOR` (`as_lumberjackunit0`) und `SETTLER_COLLECTOR` nutzen A*-Straßenpfade bzw. Terrain-Pfade, authentische Schrittdauer (`12` Ticks orthogonal, `17` diagonal) und `idle`/`move`/`move_full`/`work`-Zustände.
- **60-FPS-Interpolation & Tiefensortierung (`src/render/ViewSync.ts`, `MapRenderer.ts`):**
  - `ViewSync` interpoliert `prevPos -> currPos` über `alpha` zwischen zwei Ticks komplett ohne Allokationen; `MapRenderer` sortiert Einheiten und Multi-Tile-Gebäude gemeinsam über `DepthSorter` und lädt `buildings-pioneers` + `units-workers`.
- **UI & Speed-Steuerung (`src/ui/BuildMenu.ts`, `Hud.ts`, `ResourceBar.ts`, `index.html`, `main.ts`):**
  - Erweiterung des Baumenüs um **Lagerzelt**, **Marktplatz** und **Fischer**, Anzeige von Pionieren und Geschwindigkeitsbuttons (`⏸`, `1×`, `2×`, `4×`).
- **Tests:** `tests/economy.test.ts` (Holzfäller → Marktkarren → Kontor-Einlagerung, Matrosen → Pioniere-Aufstieg, Bit-genauer Determinismus, `ViewSync`-Interpolation).

### Meilenstein 5: Schifffahrt & Kontor-Handel (Abgeschlossen)
- **Wasser-Pathfinding (`src/sim/pathfinding/WaterPathfinder.ts`):** 8-direktionale A*-Suche auf einem um 12 Felder gepolsterten Ozean-/Küstengitter mit Octile-Heuristik, Verhinderung diagonalen Land-Clippings und wiederverwendbaren TypedArrays (`findNearestDockTile`, `findPath`).
- **Schiffsentitäten, Bootsbauer & Besiedlung (`src/sim/entities/ShipEntity.ts`, `src/sim/world/BuildValidator.ts`, `SimWorld.ts`, `Storage.ts`):**
  - Jeder Spielstart spawnt ein Start-Hukerschiff (`HUKER_SHIP`, 120t Laderaum) vor Insel 0; zusätzliche Schiffe können am **Bootsbauer** (`BOAT_BUILDER`, 550 Gold · 8 Bretter · 1 Werkzeug) gebaut werden.
  - Insel-unabhängige `SettlementInventory`-Instanzen bei gemeinsamem Spieler-Gold (`PlayerWallet`); Besiedlung weiterer Inseln erfordert ein Schiff in Küstennähe (`<= 8` Felder, `ONLY_NEAR_SHIP`) und entnimmt Bretter aus Schiffsladung/Heimatsiedlung.
- **Automatische Handelsrouten (`src/sim/economy/TradeRoute.ts`):** Mehr-Stopp-Routen (`load` / `unload` je Kontor & Ressource) mit Andock-Suche, Wartezeit und automatischem Transfer in den Schiffsladeraum und die Kontor-Lager.
- **Rendering & UI (`src/ui/ShipPanel.ts`, `BuildMenu.ts`, `BuildPreview.ts`, `main.ts`):**
  - Laden der `units-ships`-Atlanten (`as_huker0`), 60-FPS-Interpolation über `ViewSync`, Schiffsauswahl mit goldenem Selektionsring, Rechtsklick-Segeln und DOM-Handelsrouten-/Siedlungspanel.
- **Tests:** `tests/shipping-trade.test.ts` prüft Wasser-A* auf `quattro`, Schiffsbau, Inselbesiedlung und automatischen Warentransport zwischen zwei Kontoren.

### Meilenstein 6: Persistenz (Save/Load) & vollständiger Tech-Tree (Abgeschlossen)
- **Deterministische State-Serialisierung (`src/sim/world/SaveSerializer.ts`, `src/sim/core/SeededPRNG.ts`, `SimLoop.ts`, `SimWorld.ts`):**
  - Vollständiger Snapshot (`SaveGameSnapshot`) inkl. `tick`, `prngState`, `walletGold`, besiedelten Inseln, Lagerbeständen, Gebäuden, `SlotStorage`, Bedarfs-Timern, Collector-Pfaden/Zuständen, Schiffen + Handelsrouten und Katastrophen-Zählern.
  - `SimWorld.fromSnapshot(...)` rekonstruiert exakt denselben Worker-Zustand für bitgenau reproduzierbare Weiterführung.
- **Browser-Persistenz & JSON-Export/-Import (`src/ui/SaveStorage.ts`, `src/ui/Hud.ts`, `index.html`, `src/main.ts`):**
  - `IndexedDB` (`unknown-horizons-web-saves`) für lokal persistente Spielstände (`💾 Speichern` / `📂 Laden`) sowie Export/Import als `.json`-Datei (`⬇ JSON` / `⬆ JSON`).
- **Vollständiger Tech-Tree & Stufen 0–4 (`src/sim/economy/Production.ts`, `CollectorHelpers.ts`, `CollectorManager.ts`, `BuildValidator.ts`, `src/ui/BuildMenu.ts`):**
  - Unterstützung für Vorkommen-Gebäude (`CLAY_PIT` auf `CLAY_DEPOSIT`, `STONE_PIT` auf `STONE_DEPOSIT`, `MINE` auf `MOUNTAIN`), Küstenproduzenten (`SALT_PONDS`), `FARM` + alle 13 Feldtypen (`FIELD_COLLECTOR`) sowie mehrstufige Ketten (`BRICKYARD`, `SMELTERY`, `TOOLMAKER`, `WEAVER`, `DISTILLERY`, `BREWERY`, `WINERY`, `BUTCHERY`, `WINDMILL`, `BAKERY`, `BLENDER`, `PASTRY_SHOP`, `TOBACCONIST`, `STONEMASON`, `SALINE`, `CHARCOAL_BURNER`, `HUNTER`).
  - Freischaltung der Stufen **Matrosen → Pioniere → Siedler → Bürger → Kaufleute** samt Gebäude-Atlanten (`buildings-settlers`, `buildings-citizens`, `buildings-merchants`) und gestaffeltem Baumenü.
- **Öffentliche Gebäude & Katastrophen (`src/sim/economy/DisasterManager.ts`, `src/render/BuildPreview.ts`):**
  - Service-Abdeckung über **Pavillon**, **Dorfschule**, **Taverne**, **Arzt** und **Badehaus** sowie deterministischer `FireDisaster`-Kreislauf (Ausbruch, Ausbreitung innerhalb Radius 3, Verfall zu `SETTLER_RUIN` nach 480 Ticks und Löschung durch `FIRE_STATION` + `DISASTER_RECOVERY_COLLECTOR` samt animiertem Brand-Overlay).
- **Tests:** `tests/save-load.test.ts`, `tests/tech-tree.test.ts`, `tests/disasters.test.ts` (gesamt 12 Testsuiten / 24 Tests grün).

### Meilenstein 7: Neutrale Akteure, Diplomatie & KI-Gegner (Abgeschlossen)
- **Diplomatie-Matrix (`src/sim/diplomacy/DiplomacyManager.ts`, `src/shared/types.ts`, `src/sim/world/SimWorld.ts`):**
  - Symmetrische Beziehungen (`war`, `neutral`, `trade`, `alliance`), Reputationswerte (`0–100`), Tribut-, Friedens-, Handels- und Allianzaktionen sowie Ereignisprotokoll (`DiplomaticEvent`) zwischen Spieler (`1`), KI-Gegner **Vasco da Gama** (`2`), **Freihändler** (`3`) und **Schwarze Korsaren** (`4`).
- **Fahrender Händler & Piraten-Patrouillen (`src/sim/actors/NeutralActors.ts`, `src/sim/entities/ShipEntity.ts`):**
  - **Freihändler (`UNITS.TRADER_SHIP` / `as_trader0`):** Fährt regelmäßig alle nicht im Krieg stehenden Kontore an, kauft Überschusswaren (>18t) dynamisch gegen Gold (inkl. Handels-/Allianzbonus) und verkauft Mangelgüter (`<= 2t`) aus dem Laderaum.
  - **Piraten (`UNITS.PIRATE_SHIP` / `as_pirate0`):** Patrouillieren deterministisch über Kartenwegpunkte auf offener See und erheben bei Kriegszustand Tributüberfälle auf nahe Schiffe; endet sofort nach Waffenstillstand.
- **Utility-AI-Gegner (`src/sim/ai/AiOpponent.ts`, `src/render/MapRenderer.ts`, `src/render/WorldMirror.ts`):**
  - Bewertet freie Inseln, segelt mit `Vasco Huker #1` zur Zielküste, gründet eigene Siedlungen (`ownerId = 2`), verbindet Gebäude per Straßenbau und errichtet nutzwertgesteuert Holzfäller, Fischer, Wohnhäuser, Marktplatz, Pavillon und Lehm-/Ziegelkette (farblich im Renderer unterschieden).
- **Persistenz & UI (`src/ui/DiplomacyPanel.ts`, `src/ui/ShipPanel.ts`, `SaveSerializer.ts`, `index.html`, `src/main.ts`):**
  - Einklappbares Diplomatie-Panel (`⚖ Diplomatie`) mit Live-Status, Stance-Badges, Aktionsbuttons und Ereignis-Log; vollständige Mit-Serialisierung aller Fraktionen, KI-Zustände und Schiffsrouten.
- **Tests:** `tests/diplomacy-ai.test.ts` (gesamt 13 Testsuiten / 26 Tests grün).

### Meilenstein 8: Seekampf & Küstenverteidigung (Abgeschlossen)
- **Kampf- & Ballistik-Engine (`src/sim/combat/CombatManager.ts`, `src/sim/entities/ShipEntity.ts`, `src/sim/world/SimWorld.ts`):**
  - Deterministische Reichweiten- und Zielsuche (`FRIGATE` Reichweite `7.5` / `25` Schaden, `PIRATE_SHIP` `6.5` / `14`, `HUKER_SHIP` `5.0` / `6`, `WOODEN_TOWER` `10.0` / `28`, `LOOKOUT` `12.0` / `8`).
  - Kanonenkugel-Ballistik über Parabelbogen (`ProjectileView`), Treffer-/Schadensauswertung, Schiffszerstörung samt deterministischem **Treibgut-Drop (`FlotsamView`)** (Gold + Bretter + Restladung) und Bergung durch passierende Schiffe.
  - Angriffsbefehl (`ATTACK_SHIP`) auf feindliche Schiffe per Rechtsklick.
- **Werften & Küstenverteidigung (`SimWorld.ts`, `BuildMenu.ts`, `ShipPanel.ts`, `ResourceBar.ts`):**
  - **Bootsbauer (`BOAT_BUILDER`):** Bau von Handelsschiffen (`Huker`) sowie Kriegsschiffen (`Fregatte`, `UNITS.FRIGATE` / `as_frigate0`), automatische Hafenreparatur (`+15 TP / Sekunde`) und manueller Werft-Reparaturbutton (`REPAIR_SHIP`).
  - Freischaltung von **Spähposten** (`LOOKOUT`), **Signalfeuer** (`SIGNAL_FIRE`), **Kanonenturm** (`WOODEN_TOWER`), **Waffenschmiede** (`WEAPONSMITH`) und **Kanonengießerei** (`CANNON_FOUNDRY`) samt `Kanonen`-Anzeige im HUD.
- **Rendering (`src/render/BuildPreview.ts`, `MapRenderer.ts`):**
  - Parabolische Kanonenkugeln mit Bodenschatten, Treibgut-Kisten auf See, Lebensbalken über beschädigten/feindlichen Schiffen sowie `fire_left`-Breitseiten-Animation der Fregatten.
- **Tests:** `tests/naval-combat.test.ts` (gesamt 14 Testsuiten / 27 Tests grün).

### Meilenstein 9: Audio, Szenario-Engine & Late-Game-UX (Abgeschlossen)
- **Audio-Pipeline & Web Audio Engine (`scripts/build-scenarios-audio.ts`, `src/audio/AudioEngine.ts`):**
  - Export aller **36 originalen `.ogg`-Dateien** (`uh-original/content/audio/`) samt `public/assets/audio/manifest.json` (`calm`, `combat`, `menu`, `sounds`).
  - `AudioEngine` mit Lazy-Unlock, Stummschaltung (`#btn-audio` / Hotkey `M`), Stereo-Panning + Distanz-Dämpfung für räumliche Soundeffekte (`StereoPannerNode`, `GainNode`) sowie adaptivem Musikwechsel (`calm` ↔ `combat`).
- **Szenario-Engine (`scripts/build-scenarios-audio.ts`, `src/sim/scenario/ScenarioEngine.ts`, `src/ui/ScenarioPanel.ts`):**
  - Konvertierung der deutschen Kampagnen-/Tutorial-YAMLs nach `public/assets/scenarios/tutorial.json` und `public/assets/scenarios/the-unknown.json`.
  - Deterministische Event-/Trigger-Engine für UH-Bedingungen (`game_started`, `settlements_num_greater`, `building_num_of_type_greater`, `buildings_connected_to_building_gt`, `settlement_res_stored_greater`, `settler_level_greater`, `settlement_inhabitants_greater`, `player_balance_greater`, `var_gt`, `var_lt`) und Aktionen (`logbook`, `set_var`, `win`, `lose`) samt Save/Load-Persistenz.
- **Late-Game-UX, Bilanz, Engpass-Warnungen & Hotkeys (`src/sim/economy/EconomyStats.ts`, `src/ui/StatsPanel.ts`, `BuildMenu.ts`, `Hud.ts`, `main.ts`):**
  - Wirtschafts-Bilanz (`Steuern/Min`, `Unterhalt/Min`, `Netto-Bilanz`), klickbare Produktionsengpass-Warnungen (`Keine Straße`, `Fehlt Rohstoff`, `Lager voll`), Gebäude-Kontextinspektor beim Anklicken (`#inspector-box`), ausführliche Bau-Tooltips (`#context-tooltip`) sowie vollständige Tastatur-Hotkeys (`B`, `T`, `H`, `X`, `R`, `K`, `J`, `U`, `M`, `Space`, `1/2/3`, `Esc`).
- **Tests:** `tests/scenario-stats.test.ts` (gesamt 15 Testsuiten / 29 Tests grün).

### QoL-Politur: Deutsche Lokalisierung, Minimap & Startmenü (Abgeschlossen)
- **Durchgehende deutsche Lokalisierung (`src/shared/deNames.ts`, `EconomyStats.ts`, `StatsPanel.ts`, `NeutralActors.ts`):**
  - Zentrale Zuordnung `BUILDING_DE_NAMES` und `RESOURCE_DE_NAMES` ersetzt englische Roh-Strings aus `game-data.json` (`Kontor`, `Ziegelei`, `Nahrung`, `Ziegel`, `Bretter`, etc.) in Inspektor (`#inspector-box`), Bilanz/Engpässen (`#stats-panel`) und Freihändler-Ereignissen.
- **Interaktive Taktikkarte / Minimap (`src/ui/Minimap.ts`, `index.html`, `src/main.ts`):**
  - Unten links angedocktes `#minimap-box` (`152×152 px`) mit vorgerendertem Terrain-/Insel-Cache, Fraktions-Territorien, Gebäuden, Schiffen, aktiven Bränden und Kamera-Ausschnitt inkl. Klick- & Drag-Navigation.
- **Start- & Pausenmenü (`src/ui/StartOverlay.ts`, `index.html`, `src/main.ts`):**
  - Glassmorphes `#start-overlay` beim Spielstart sowie jederzeit per HUD-Button `☰ Menü` (`#btn-main-menu`) oder `Esc` erreichbar; erlaubt Karten- und Szenariowahl (`Freies Spiel`, `Einführung`, `Die Unbekannte Insel`) sowie Direktladen des IndexedDB-Spielstands.

### Meilenstein 10: Gebäude-Beschuss, Reparatur & Insel-Übernahme (Abgeschlossen)
- **Gebäude-Trefferpunkte & Küstenbeschuss (`src/sim/combat/CombatManager.ts`, `ShipEntity.ts`, `SimWorld.ts`, `types.ts`):**
  - Strukturelle TP-Pools (`defaultMaxHpForBuilding`: z. B. Kontor `600`, Kanonenturm `260`, Spähposten/Signalfeuer `200`, Betriebe/Häuser `150–240`) samt voller Save/Load-Serialisierung.
  - Fregatten & Piratenschiffe bombardieren feindliche Küstenanlagen im Kanonen-Radius (oder per explizitem `ATTACK_BUILDING`-Rechtsklickbefehl inkl. Anfahrt via `WaterPathfinder`); Kanonentürme (`18` Schaden / `28` Ticks) erwidern das Feuer.
  - Fällt ein feindlicher **Kontor** auf `0 TP`, werden Siedlungs-Inventory, `warehouses`-Eintrag und besetzte Insel-Territorien (`grid.settlementOwner`, `settledIslands`) in Simulation & `WorldMirror` wieder freigegeben, sodass die Insel erobert und neu besiedelt werden kann.
  - Außerdem Schutz in `SimWorld.ts` ergänzt: `ONLY_NEAR_SHIP` greift nur bei echter Kolonisierung einer zweiten eigenen Insel (nicht beim ersten eigenen Kontor, wenn eine andere Fraktion bereits gesiedelt hat).
- **Rendering & Gebäude-Reparatur (`BuildPreview.ts`, `StatsPanel.ts`, `WorldMirror.ts`, `main.ts`):**
  - Fraktionsfarbige Lebensbalken über beschädigten Gebäuden im Viewport, `TP`-Anzeige im Gebäude-Inspektor (`#inspector-box`) und Reparatur-Button (`REPAIR_BUILDING`, Goldkosten proportional zu fehlenden TP).
- **Tests:** Zweiter Integrationsfall in `tests/naval-combat.test.ts` (gesamt 15 Testsuiten / 30 Tests grün).

### Meilenstein 11: Pest-Epidemien & Medizin-Versorgung (Abgeschlossen)
- **Deterministische Pest-Ausbrüche (`src/sim/economy/DisasterManager.ts`, `Production.ts`, `SaveSerializer.ts`, `SimWorld.ts`):**
  - Periodischer Ausbruchs-Check (`PLAGUE_CHECK_INTERVAL = 1200` Ticks, ab `TIER.SETTLERS` & `>= 12` Siedler-Einwohnern; erhöhte Wahrscheinlichkeit bei niedriger Zufriedenheit `< 50`).
  - Aktive Pest-Herde senken Bewohner alle `160` Ticks (`PLAGUE_DEATH_INTERVAL`), blockieren Wachstum/Aufstiege, breiten sich im Radius `3` aus (`PLAGUE_EXPANSION_INTERVAL = 240`) und verwandeln unbehandelte Häuser nach `640` Ticks (`PLAGUE_HAVOC_TICKS`) in `SETTLER_RUIN`. Volle Save/Load-Persistenz über `plagueCheckCounter` + `diseaseTicksRemaining`.
- **Arzt & Heilkräuter-Verbrauch (`src/sim/economy/CollectorManager.ts`):**
  - `DOCTOR` zieht per `BUILDING_COLLECTOR` `RES.MEDICAL_HERBS` (`HERBARY` → `FARM` → Kontor) ein und entsendet bei Pestausbruch seinen `DISASTER_RECOVERY_COLLECTOR` nur bei verfügbarem Heilkraut (`home.storage` oder `settlement`), verbraucht beim Heilen `1` Einheit `MEDICAL_HERBS` und heilt das betroffene Haus sofort.
- **Visualisierung & UI (`BuildPreview.ts`, `ResourceBar.ts`, `StatsPanel.ts`, `index.html`, `main.ts`):**
  - Pulsierende grüne Pest-Sporen-Overlays in `updateDisasterOverlays`, klickbare `#res-plague`-HUD-Warnpille (`☣ n` springt per Klick zum betroffenen Haus) und `☣ PEST!`-Status im Gebäude-Inspektor.
- **Tests:** Erweiterung von `tests/disasters.test.ts` (gesamt 15 Testsuiten / 31 Tests grün).

### Meilenstein 12: Konfigurierbare Kontor-Handelslimits (Abgeschlossen)
- **Handelsgebote pro Kontor (`src/shared/types.ts`, `SimWorld.ts`, `SaveSerializer.ts`, `worker.ts`):**
  - `WarehouseInfo.tradeOffers` speichert je Ressource Modus (`none` / `buy` / `sell`) und Mengengrenze `limit` (`0..200`), gesteuert über `SET_WAREHOUSE_TRADE` und vollständig persistent im `SaveGameSnapshot`.
- **Freihändler-Abwicklung (`src/sim/actors/NeutralActors.ts`):**
  - `executeTraderDockDeal` wertet zuerst explizite Spieler-Verkaufsgebote (`stock > limit`, kauft bis zu `8t` Überschuss) und Ankaufsgebote (`stock < limit`, liefert bis `limit`) aus; erweiterte `RESTOCK_TARGETS` um `Salz`, `Spirituosen`, `Heilkräuter` und `Tabakwaren`. Für nicht konfigurierte Güter bleibt die Standard-Automatik (`> 18` Überschuss / `<= 2` Knappheit) erhalten.
- **Kontor-Handel-UI (`src/ui/ShipPanel.ts`, `index.html`, `src/main.ts`):**
  - Neue Sektion `#kontor-trade-box` im Siedlungs-/Schiffspanel (`Bretter`, `Nahrung`, `Werkzeug`, `Ziegel`, `Textilien`, `Salz`, `Spirituosen`, `Heilkräuter`, `Tabakwaren`) mit Modus `Kauf bis` / `Verk. ab`, Limit-Feld, Liste aktiver Regeln und direktem `✕`-Entfernen.
- **Tests:** Erweiterung von `tests/diplomacy-ai.test.ts` (gesamt 15 Testsuiten / 32 Tests grün).

### Meilenstein 13: Tier 5 Aristokraten, Kasernen & Landkampf-Basis (Abgeschlossen)
- **Tier 5 — Aristokraten (`src/sim/economy/Production.ts`, `SimWorld.ts`, `ResourceBar.ts`, `StatsPanel.ts`):**
  - Aufstiegs-Logik von Stufe 4 (`Kaufleute`) → Stufe 5 (`Aristokraten`, `taxIncome = 28`, `inhabitantsMax = 21`) bei Bildung + Hygiene + Arzt + Luxusgütern (`Speisewürze` / `Süßwaren`, via `SlotStorage`-Erweiterung direkt am Wohnhaus verfügbar) + Baustoffen. `getTierCounts()[5]`, HUD-Anzeige (`Arist`) und `StatsPanel` aktualisiert.
- **Kaserne, Land-Pathfinding & Nahkampf (`src/sim/entities/GroundUnitEntity.ts`, `AStar.ts`, `CombatManager.ts`, `SimWorld.ts`, `worker.ts`, `SaveSerializer.ts`):**
  - 8-Wege-Insel-Pathfinding (`findLandPath`, `findNearestWalkableLandTile` umgeht solide Bauwerke über Straßen/Wiesen/Wälder), Rekrutierung von Schwertkämpfern (`RECRUIT_SOLDIER`: `300 G + 1 Schwert`, auch über Freihändler handelbar), Nahkampf zwischen Bodentruppen (`18` Schaden / `18` Ticks) und Gebäudebelagerung (`14` Schaden / `20` Ticks). Volle Save/Load-Persistenz (`groundUnits`, `nextGroundUnitId`).
- **UI & Steuerung (`BuildMenu.ts`, `ShipPanel.ts`, `StatsPanel.ts`, `BuildPreview.ts`, `main.ts`):**
  - `Kaserne` im `Siedler`-Baumenü (`320 TP`), Rekrutierbutton im Kasernen-Inspektor, Linksklick-Auswahl & Rechtsklick-Marsch/Angriff für Schwertkämpfer inkl. Lebensbalken im Viewport; Freihändler verarbeitet mehrere explizite An-/Verkaufsregeln je Hafenbesuch (`NeutralActors.ts`).
- **Tests:** Neue Suite `tests/ground-combat-tier5.test.ts` (gesamt 16 Testsuiten / 34 Tests grün).

### Deployment & Git-Hygiene: Cloudflare Pages CI/CD (Abgeschlossen)
- **Zero-Bloat Repository (`.gitignore`, `package.json`, `README.md`):**
  - `.gitignore` schließt `uh-original/`, `public/assets/`, `dist/`, `.vite/`, `.wrangler/`, `.env*` sauber aus.
  - `package.json` standardisiert `"build": "vite build"`, `"build:data": "tsx scripts/build-data.ts && tsx scripts/build-scenarios-audio.ts"`, `"build:assets"`, `"verify:cf-limits"` (25-MiB-Einzeldateicheck in `dist/`).
- **Cloudflare Pages Konfiguration (`public/_headers`, `wrangler.toml`, `.github/workflows/deploy-cloudflare.yml`):**
  - `COOP`/`COEP`-Header in `public/_headers` (wird nach `dist/_headers` kopiert) + `Cache-Control` (`immutable` für `/assets/*`).
  - GitHub-Actions-Pipeline nutzt **Node.js 24 LTS** (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/cache@v5`, `cloudflare/wrangler-action@v4`, passend zu `engines.node >= 24.0.0` und `@types/node` v24), baut/cached `public/assets` aus `uh-original`, führt `typecheck`, `test`, `build` & `verify:cf-limits` aus und lädt `dist/` auf `unknown-horizons-web` hoch.

### Grafik-Remastering: HD-Pipeline, Smooth-Motion & GLSL-Shader (Abgeschlossen)
- **AP 1 — HD-Pipeline & HiDPI (`constants.ts`, `scripts/build-assets.ts`, `CameraController.ts`, `BuildPreview.ts`, `main.ts`):**
  - `ASSET_SCALE = 2` (`128×64 px` Kacheln), angepasste Viewport-Zoomgrenzen (`0.125×..2.0×`, Startzoom `0.50×`), gescalte UI-/Combat-Overlays sowie `autoDensity: true` / HiDPI-Canvas (`resolution <= 2`).
  - `npm run build:assets` skaliert Sprites automatisch (primär `realesrgan-ncnn-vulkan`, garantierter Node-Fallback via `sharp` Lanczos3 + Unsharp-Masking), skaliert XML-Offsets falls vorhanden und packt `4096×4096` PNG-Atlanten mit Cloudflare-25-MiB-Prüfung (`src/sim/` unverändert).
- **AP 2 — Smooth-Motion & prozedurale Mikro-Animation (`ViewSync.ts`, `AssetLoader.ts`, `MapRenderer.ts`):**
  - Gedämpfte Kürzestbogen-Winkelinterpolation (`lerpAngleDeg` / `visualHeading`), Sub-Tick-Projektilinterpolation und dynamische Richtungsauflösung (`resolveClosestAngleKey` für `8`–`64+` Winkel) ohne per-Frame-Allokationen.
  - Prozedurales Wellen-Wippen & Kurven-Neigung für Schiffe sowie Viewport-gecullter Wind-Sway (`skew.x`) für Bäume/Vegetation.
- **AP 3 — GLSL-Wasser-Shader, Wolkenschatten & Glow (`WaterLayer.ts`, `AtmosphereLayer.ts`, `Layers.ts`, `Hud.ts`, `index.html`):**
  - PixiJS v8 `Filter` auf `layers.water` mit welt-synchronisierten Doppel-Wellen, `uDepthTex`-Küstendistanzfeld (Türkis-Tiefenverlauf & animierte Brandung) und getrenntem `coastTilemap`-Sandübergang.
  - Ziehende Wolkenschatten, warmes `ColorMatrixFilter`-Daylight-Grading, gepoolter additiver Feuer-/Schmiede-/Hafenlaternen-Glow mit `BlurFilter`-Bloom und live umschaltbarem `#graphics-quality`-Menü (`Niedrig / Mittel / Hoch`).
- **Tests:** `tests/iso-math.test.ts` auf `TILE_HALF_WIDTH`/`TILE_HALF_HEIGHT` umgestellt + neue Suite `tests/render-motion.test.ts` (gesamt 17 Testsuiten / 39 Tests grün).

---

## 3. Roadmap & Ausführungsplan (Streng sequenziell)

1. **Meilenstein 1: Repository-Setup & ETL-Pipeline** — ✅ Abgeschlossen
2. **Meilenstein 2: Isometrischer Map-Renderer & Kamera** — ✅ Abgeschlossen
3. **Meilenstein 3: Grid-System, Baumodus & Straßen-Pathfinding** — ✅ Abgeschlossen
4. **Meilenstein 4: Wirtschaftskreislauf & Marktkarren** — ✅ Abgeschlossen
5. **Meilenstein 5: Schifffahrt & Kontor-Handel** — ✅ Abgeschlossen
6. **Meilenstein 6: Persistenz (Save/Load) & vollständiger Tech-Tree** — ✅ Abgeschlossen
7. **Meilenstein 7: Neutrale Akteure, Diplomatie & KI-Gegner** — ✅ Abgeschlossen
8. **Meilenstein 8: Seekampf & Küstenverteidigung** — ✅ Abgeschlossen
9. **Meilenstein 9: Audio, Szenario-Engine & Late-Game-UX** — ✅ Abgeschlossen
10. **QoL-Politur: Deutsche Namen, Minimap & Startmenü** — ✅ Abgeschlossen
11. **Meilenstein 10: Gebäude-Beschuss, Reparatur & Insel-Übernahme** — ✅ Abgeschlossen
12. **Meilenstein 11: Pest-Epidemien & Medizin-Versorgung (`DOCTOR` + Heilkräuter)** — ✅ Abgeschlossen
13. **Meilenstein 12: Konfigurierbare Kontor-Handelslimits (An-/Verkauf für Freihändler)** — ✅ Abgeschlossen
14. **Meilenstein 13: Tier 5 (Aristokraten), Kasernen & Landkampf-Basis** — ✅ Abgeschlossen
15. **Meilenstein 14: Deterministischer WebRTC-Lockstep-Multiplayer** — ⏳ Nächster

---

## 4. Technische Learnings (Aus dem Original-Code & der Engine)

1. **Keine XML-Offsets für Sprites in `uh-original`:**
   - In `uh-original/horizons/util/loaders/sqliteanimationloader.py` und `ground.py` werden Offsets dynamisch per Formel berechnet: `yShift = Math.floor(w / 4) - Math.floor(h / 2)`.
   - Das entspricht in Pixeln der Originalgrafik exakt dem Mittelpunkt des unteren isometrischen Bodendiamanten: `anchorX = 0.5`, `anchorY = (h - Math.floor(w / 4)) / h`.
   - Beispiele verifiziert an echten PNGs: `ts_grass0` ist `64×64` (`anchorY = 0.75`), 2×2-Gebäude `128×128` (`anchorY = 0.75`), 3×3-Kontor `192×128` (`anchorY = 0.625`), Bäume `64×128` (`anchorY = 0.875`).
2. **Trimming & `@pixi/tilemap` (`CompositeTilemap`):**
   - `CompositeTilemap.tile()` ignoriert `texture.trim` und `texture.defaultAnchor` und setzt standardmäßig `tileWidth = texture.orig.width`, was getrimmte Sprites aus dem Atlas strecken würde.
   - **Lösung:** Explizit `tileWidth: tex.frame.width`, `tileHeight: tex.frame.height` übergeben und Position über `sx - anchorX * origW + trimX` bzw. `sy - anchorY * origH + trimY` korrigieren.
3. **SQLite-Maps & Natur-Objekte:**
   - Die Dateien unter `uh-original/content/maps/*.sqlite` enthalten nur `ground` (`island_id, x, y, ground_id, action_id, rotation`) und `properties`. Bäume, Felsen, Lehm-/Steinvorkommen und Berge werden im Original prozedural beim Laden erzeugt (`worldutils.py`).
   - Baum-Actionsets (`as_maple0` etc.) nutzen die Aktion `idle_full` (nicht `idle`); Berge/Vorkommen/Ambient nutzen `idle`.
4. **Kamerarotation & Kachelrotation:**
   - Bei Drehung der Kamera auf `camRot ∈ {45, 135, 225, 315}` wird ein Grid-Punkt per `rotateGridToView` transformiert und die angezeigte Sprite-Rotation ergibt sich exakt über `((worldRot - (camRot - 45)) % 360 + 360) % 360`.
   - Ein 10×10-Tiefseeblock (`ts_deep0`, `640×320`) passt pixelgenau über `footprintScreenCenter(gx, gy, 10, 10, camRot)` unter alle 1×1-Inselkacheln.
5. **Multi-Tile Depth-Sorting:**
   - Naives `y`-Sorting führt bei rechteckigen Gebäuden/Objekten (z. B. `1×4` neben `1×1`) zu Clipping.
   - Korrekte Relation im View-Space: `A` vor `B`, falls `(A.vx1 <= B.vx0 && A.vy0 < B.vy1) || (A.vy1 <= B.vy0 && A.vx0 < B.vx1)`.
6. **`free-tex-packer-core` in ESM/Node:**
   - Das Paket exportiert zur Laufzeit nur `pack` und `packAsync`; Enums wie `TrimMode` sind nur TS-Typen (daher String-Literale nutzen). Große Kategorien (`buildings/*`, `units/*`) in Teilkategorien packen, um Jimp-RAM-Spitzen zu vermeiden.
7. **Bauvorschriften, Straßen-Bitmaske & Viewport-Steuerung:**
   - `Warehouse` (`BuildableSingleOnCoast`) benötigt auf seinem 3×3-Footprint mindestens 1 `coastline`- und 1 `constructible`-Kachel auf derselben Insel und dreht sich automatisch zur Küstenseite.
   - Bäume und Ambient (`TREE`, `AMBIENT`) sind überbaubar (`tearIds`), während Gebäude, Berge und Ressourcen-Vorkommen blockieren.
   - Straßen-Bitmasken (`tile_orientation.py`) prüfen zuerst `a..d` und fügen `e..h` nur hinzu, wenn beide angrenzenden Hauptrichtungen belegt sind; das Drag-Werkzeug nutzt minimal-abbiegendes A*.
   - Bei aktivem Bauwerkzeug wird das `drag`-Plugin von `pixi-viewport` pausiert (`camera.setDragEnabled(false)`), damit Linksklick/-Drag baut und Rechtsklick/`Esc` abbricht.
8. **Einheiten-Geschwindigkeit & 8-Wege-Blickrichtung (`movingobject.py`, `as_carrier0`):**
   - `velocity: 12.0` in den UH-YAMLs bedeutet **12 Ticks pro orthogonalem Feld** (und `17` Ticks diagonal) bei 16 TPS.
   - Die 8 Sprite-Winkel (`0°, 45°, ..., 315°`) entsprechen Bildschirm-Gegen-Uhrzeigersinn mit `0° = Bildschirm-Rechts (+x, -y)`: `atan2(-(dx + dy), dx - dy)`.
   - `UNIT_SNAPSHOT` als `Transferable` (`Float32Array`) + gemeinsames `DepthSorter`-Sorting für Einheiten und Multi-Tile-Gebäude verhindert Clipping bei vorbeifahrenden Marktkarren.
9. **Schifffahrt, Bootsbauer & Besiedlung (`boatbuilder.yaml`, `huker.yaml`):**
   - `BOAT_BUILDER` nutzt in `game-data.json` das Actionset `as_boat_builder0` unter `TIER.PIONEERS` (aus `buildings-pioneers`) und hat Produktionslinien in `ShipProducerComponent`.
   - `WaterPathfinder` prüft bei diagonalen Schritten beide orthogonalen Nachbarfelder, damit Schiffe niemals Ecken von Inselkacheln schneiden.

10. **Wohnhaus-`SlotsStorage` & Vorkommen-Bauvorschriften (`tent.yaml`, `buildable.py`):**
   - `tent.yaml` definiert nur feste Slots (`3` Textilien, `5` Nahrung, `27` Gemeinschaft/Taverne, `29` Salz, `32` Tabakwaren, `96` Hygiene, `98` Pest, `99` Feuer). Upgrades bis Stufe 4 prüfen daher authentisch diese versorgten Slots sowie Service-Abdeckung (`MAIN_SQUARE`, `PAVILION`, `VILLAGE_SCHOOL`, `TAVERN`, `PUBLIC_BATH`).
   - `CLAY_PIT`, `STONE_PIT` und `MINE` verlangen in `BuildValidator.ts` exakte Überdeckung des jeweiligen Naturvorkommens (`NO_DEPOSIT`) und ersetzen dieses über `tearIds`.

11. **Multi-Fraktionen-Siedlungsansprüche & UI-Dock (`WorldMirror.ts`, `index.html`):**
   - `WorldMirror` muss bei `applyDiff` (`claimedTiles`) den jeweiligen Inselbesitzer (`islandOwners`, z. B. KI `ownerId = 2`) statt pauschal Spieler `1` zuweisen, damit die lokale Bauvorschau fremde Siedlungen nicht fälschlich als bebaubar markiert.
   - `#hud-controls-hint` und `#build-menu` liegen gemeinsam in `#bottom-dock` (`flex-direction: column`), damit sich Hinweiszeile und mehrzeilige Baumenü-Tabs bei kleineren Viewports nicht überlagern.

12. **Straßen-Sprite-Weltrotation (`BuildValidator.ts`, `MapRenderer.ts`, `_rotate_roads`):**
   - Durch die FIFE-Spiegelung in `uh-gfx-scanner.ts` (`_rotate_roads` mit Zyklus `a→b→c→d`) zeigt in `as_trail` bei `viewRot = 315` die Richtung `d` (`x-1`) nach NW (`a/45`), `a` (`y-1`) nach NE (`a/315`), `b` (`x+1`) nach SE (`a/225`) und `c` (`y+1`) nach SW (`a/135`), exakt passend zu `IsoMath.gridToScreen` bei `camRot = 45`.
   - Straßen (`TRAIL`, `GRAVEL_PATH`) müssen deshalb immer mit fester Weltrotation `315` statt `45` (oder der per `R` geänderten Gebäuderotation) platziert und in `MapRenderer` gerendert werden, sonst dreht sich jedes Straßensegment um `90°` quer zur Fahrtrichtung.

13. **Chrome-Zoom, Trackpad-Pinch & Responsive Fixed-HUD (`CameraController.ts`, `Hud.ts`, `index.html`):**
   - `pixi-viewport` nutzt standardmäßig `passiveWheel: true` (`trackpadPinch: false`), wodurch Chrome bei Trackpad-Pinch oder `Ctrl+Mausrad` den Browser-Visual-Viewport zoomt und `position: fixed`-UI-Leisten aus dem Bild schiebt.
   - **Lösung:** `passiveWheel: false`, `trackpadPinch: true`, globaler nicht-passiver `ctrlKey`-Wheel-Guard, `touch-action: none` auf `#app canvas`, `autoDensity: true` sowie dynamische `--hud-bottom`-Positionierung per `ResizeObserver` und kompakte Breakpoints für stark gezoomte Viewports.

14. **PixiJS v8 `Filter`, Küsten-Ausrichtung & Binnenseen (`WaterLayer.ts`, `MapRenderer.ts`, `Layers.ts`):**
   - `container.filterArea` wird in PixiJS v8 durch `container.worldTransform` transformiert; ohne `filterArea` nutzt PixiJS automatisch die kamerasynchrone Backdrop-Bounds mit `clipToViewport: true`, und Qualitäts-Toggles schalten per `filter.enabled` um.
   - **SQLite-Kachelrotation (`(tileRot + 270) % 360`):** Wie bei Straßen besitzen die `.sqlite`-Terrain-Rotationen (`ts_grass-beach0`, `ts_beach-shallow0`, `ts_shallow-deep0`) in `uh-original` einen `+90°`-Versatz gegenüber `IsoMath`; das `-90°`-Mapping in `MapRenderer.ts` verbindet alle Insel- und Binnenseeküsten nahtlos ohne Zickzack-Stufen.
   - **Getrennte Küstenschicht & Binnenseen:** `coastTilemap` (`BEACH_SHALLOW`) liegt in einem eigenen `coast`-Layer mit `COAST_FEATHER_FRAG` (weicher Sand-zu-Wasser-Alphaübergang ohne dunklen Backdrop-Bleed), und `buildCoastalDistanceField` isoliert per Außenrand-BFS offene Meeresküsten (`oceanFactor = 1`) von ruhigen Binnenseen (`oceanFactor = 0`, ohne helle Brandung).
   - **Sub-Pixel-Animation:** `roundPixels: false` in `app.init()` und auf Vegetations-/Schiffs-Sprites verhindert `1px`-Treppensprünge beim leichten Baum-Windwiegen (`skew.x`/`rotation`) und Schiffs-Wippen.
15. **Entschlacktes In-Game-HUD, Untermenü & Vollständige Deutsche Lokalisierung (`index.html`, `StartOverlay.ts`, `deNames.ts`, `BuildMenu.ts`):**
   - **Fokussierte Top-Bar (`#hud`):** Zeigt während des Spielens ausschließlich Spielressourcen, Warn-Pills (`🔥`/`☣`), Spielfenster (`Bilanz`, `Szenario`, `Diplomatie`), Zeitraffer (`⏸`/`1×`/`2×`/`4×`), Kamera (`Q`/`E`/Zoom) und `☰ Menü`.
   - **Verwaltungs-Untermenü (`#start-overlay`):** Bündelt Karten- & Szenarioauswahl, IndexedDB-Speichern/Laden, JSON-Export/Import, Grafik-Qualität, Ton-Umschaltung und technischen Map-/Tick-Status (`#hud-status`); schließbar per `✕ Weiter`, `Esc` oder Klick außerhalb des Dialogs.
   - **Deutsche Gebäude-Erklärungen (`deNames.ts`):** `BUILDING_DE_TOOLTIPS` und `getGermanBuildingTooltip()` übersetzen sämtliche `BUILDINGS`-Tooltips vollständig ins Deutsche (verifiziert durch `tests/build-system.test.ts`).

---

## 5. Verbindliche Regeln & Guardrails

1. **Architektur-Isolation:** `src/sim/` importiert **niemals** `pixi.js`, `pixi-viewport`, `@pixi/*`, `window`, `document` oder DOM-APIs (automatisch geprüft in `tests/sim.test.ts`).
2. **TypeScript-Strenge:** `strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`. Kein `any`, kein `@ts-ignore`. Externe JSONs werden über Type Guards (`src/shared/guards.ts`) validiert.
3. **Zero-Allocation in Hot-Loops:** In `tick()`, `update()` und `render()` keine neuen `{}` / `[]` / Closures pro Frame oder Entity erzeugen (wiederverwendbare `IsoPoint`-/`TypedArray`-Puffer nutzen).
4. **Determinismus:** In `src/sim/` niemals `Math.random()` oder `Date.now()` verwenden — ausschließlich `SeededPRNG` (Mulberry32) und `tickCount` bei `TICK_RATE = 16`.
5. **Dateigröße & Modularität:** Dateien fokussiert und klein halten (Richtwert max. 250–300 Zeilen).
6. **Abnahme-Kriterium je Meilenstein:** `tsc --noEmit` fehlerfrei, alle Vitest-Tests grün, `vite build` erfolgreich, App startet im Browser ohne Runtime-/Konsolenfehler, und `PROJECT_DOCS.md` ist aktualisiert.
