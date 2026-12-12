import { TICK_DURATION_MS } from '../shared/constants';
import type { MainToSimMessage, SimToMainMessage } from '../shared/types';
import { SimWorld, type MutationDiff } from './world/SimWorld';

let world: SimWorld | null = null;
let timerId: ReturnType<typeof setInterval> | null = null;
let hadUnitsLastTick = false;
let lastCompletedLockstepTurn = -1;

function post(msg: SimToMainMessage, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

function emitDiff(currentWorld: SimWorld, diff: MutationDiff): void {
  post({
    type: 'STATE_DIFF',
    tick: currentWorld.loop.getTick(),
    resources: currentWorld.getSnapshotResources(),
    activeIslandId: currentWorld.getActiveIslandId(),
    inhabitants: currentWorld.getInhabitants(),
    pioneers: currentWorld.getPioneerCount(),
    tierCounts: currentWorld.getTierCounts(),
    unlockedTier: currentWorld.getUnlockedTier(),
    activeFires: currentWorld.getActiveFires(),
    activePlagues: currentWorld.getActivePlagues(),
    statusBadges: currentWorld.getBuildingStatusBadges(),
    revealedFogCells: currentWorld.drainFogReveals(),
    settlementCount: currentWorld.settledIslands.size,
    warehouses: currentWorld.getWarehouseSummaries(),
    ships: currentWorld.getShipSummaries(),
    groundUnits: currentWorld.getGroundUnitSummaries(),
    diplomacy: currentWorld.getDiplomacyEntries(),
    diplomaticEvents: currentWorld.getDiplomaticEvents(),
    diplomaticProposals: currentWorld.getDiplomaticProposals(),
    islandFertilities: currentWorld.getIslandFertilitiesSnapshot(),
    islandNames: currentWorld.getIslandNamesSnapshot(),
    islandSpecializations: currentWorld.getIslandSpecializationsSnapshot(),
    islandItems: currentWorld.getIslandItemsSnapshot(),
    wind: currentWorld.getWindState(),
    worldEvent: currentWorld.getWorldEventView(),
    expeditions: currentWorld.getExpeditionViews(),
    ownedItems: currentWorld.getOwnedItems(),
    projectiles: currentWorld.getProjectileViews(),
    flotsam: currentWorld.getFlotsamViews(),
    economyStats: currentWorld.getEconomyStats(),
    scenarioProgress: currentWorld.getScenarioProgress(),
    quests: currentWorld.getQuestViews(),
    completedQuestsCount: currentWorld.getCompletedQuestsCount(),
    victoryState: currentWorld.getVictoryState(),
    victoryGoals: currentWorld.getVictoryGoals(),
    soundCues: currentWorld.drainSoundCues(),
    addedBuildings: diff.addedBuildings,
    updatedBuildings: diff.updatedBuildings,
    removedBuildingIds: diff.removedBuildingIds,
    claimedTiles: diff.claimedTiles,
  });
}

function emitReady(currentWorld: SimWorld): void {
  post({
    type: 'READY',
    tick: currentWorld.loop.getTick(),
    resources: currentWorld.getSnapshotResources(),
    activeIslandId: currentWorld.getActiveIslandId(),
    inhabitants: currentWorld.getInhabitants(),
    pioneers: currentWorld.getPioneerCount(),
    tierCounts: currentWorld.getTierCounts(),
    unlockedTier: currentWorld.getUnlockedTier(),
    activeFires: currentWorld.getActiveFires(),
    activePlagues: currentWorld.getActivePlagues(),
    statusBadges: currentWorld.getBuildingStatusBadges(),
    fogOfWar: currentWorld.fog.exportSnapshot(),
    buildings: currentWorld.getAllBuildings(),
    warehouses: currentWorld.getWarehouseSummaries(),
    ships: currentWorld.getShipSummaries(),
    groundUnits: currentWorld.getGroundUnitSummaries(),
    settlementCount: currentWorld.settledIslands.size,
    diplomacy: currentWorld.getDiplomacyEntries(),
    diplomaticEvents: currentWorld.getDiplomaticEvents(),
    diplomaticProposals: currentWorld.getDiplomaticProposals(),
    islandFertilities: currentWorld.getIslandFertilitiesSnapshot(),
    islandNames: currentWorld.getIslandNamesSnapshot(),
    islandSpecializations: currentWorld.getIslandSpecializationsSnapshot(),
    islandItems: currentWorld.getIslandItemsSnapshot(),
    wind: currentWorld.getWindState(),
    worldEvent: currentWorld.getWorldEventView(),
    expeditions: currentWorld.getExpeditionViews(),
    ownedItems: currentWorld.getOwnedItems(),
    projectiles: currentWorld.getProjectileViews(),
    flotsam: currentWorld.getFlotsamViews(),
    economyStats: currentWorld.getEconomyStats(),
    scenarioProgress: currentWorld.getScenarioProgress(),
    quests: currentWorld.getQuestViews(),
    completedQuestsCount: currentWorld.getCompletedQuestsCount(),
    victoryState: currentWorld.getVictoryState(),
    victoryGoals: currentWorld.getVictoryGoals(),
  });
}

let lastDiffEmitMs = 0;

function restartTimer(speedMultiplier: number): void {
  if (timerId !== null) clearInterval(timerId);
  const speed = Math.max(0.25, speedMultiplier);
  timerId = setInterval(() => {
    if (!world) return;
    if (world.loop.isPaused()) return;
    const step = world.stepTick();
    if (step.unitSnapshot.length > 0 || hadUnitsLastTick) {
      hadUnitsLastTick = step.unitSnapshot.length > 0;
      post(
        { type: 'UNIT_SNAPSHOT', tick: step.tick, units: step.unitSnapshot },
        [step.unitSnapshot.buffer],
      );
    }
    const hasStructuralDiff =
      step.addedBuildings.length > 0 ||
      step.updatedBuildings.length > 0 ||
      step.removedBuildingIds.length > 0 ||
      step.claimedTiles.length > 0;
    const fires = world.getActiveFires();
    const plagues = world.getActivePlagues();
    const nowMs = performance.now();
    const wantsRoutineDiff =
      step.stateChanged || ((fires.length > 0 || plagues.length > 0) && step.tick % 4 === 0);
    if (hasStructuralDiff || (wantsRoutineDiff && nowMs - lastDiffEmitMs >= 160)) {
      lastDiffEmitMs = nowMs;
      emitDiff(world, {
        addedBuildings: step.addedBuildings,
        updatedBuildings: step.updatedBuildings,
        removedBuildingIds: step.removedBuildingIds,
        claimedTiles: step.claimedTiles,
      });
    }
    if (step.tick % 2 === 0 || hasStructuralDiff) {
      post({ type: 'TICK_ACK', tick: step.tick });
    }
  }, TICK_DURATION_MS / speed);
}

self.onmessage = (event: MessageEvent<MainToSimMessage>): void => {
  const msg = event.data;
  switch (msg.type) {
    case 'INIT': {
      world = new SimWorld(
        msg.seed,
        msg.mapData,
        msg.gameData,
        false,
        msg.scenario ?? null,
        msg.enforceTierUnlocks ?? true,
        {
          difficulty: msg.difficulty ?? 'normal',
          enableConstructionSites: msg.enableConstructionSites ?? true,
          enforceStorageLimits: msg.enforceStorageLimits ?? true,
          enforceFertilities: msg.enforceFertilities ?? true,
          enableFiniteDeposits: msg.enableFiniteDeposits ?? true,
          enableTreeRegrowth: msg.enableTreeRegrowth ?? true,
          ...(msg.matchSettings ? { matchSettings: msg.matchSettings } : {}),
        },
      );
      hadUnitsLastTick = false;
      emitReady(world);
      restartTimer(1);
      break;
    }
    case 'SET_SCENARIO': {
      if (!world) return;
      world.setScenario(msg.scenario);
      emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      break;
    }
    case 'ACCEPT_QUEST': {
      if (!world) return;
      if (world.acceptQuest(msg.questId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: '📋 Nebenauftrag angenommen!' });
      }
      break;
    }
    case 'DECLINE_QUEST': {
      if (!world) return;
      if (world.declineQuest(msg.questId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'DELIVER_QUEST': {
      if (!world) return;
      const res = world.deliverQuest(msg.questId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: '🏅 Waren geliefert — Belohnung erhalten!' });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason ?? 'Lieferung nicht möglich.', isError: true });
      }
      break;
    }
    case 'ACKNOWLEDGE_VICTORY': {
      if (!world) return;
      if (world.acknowledgeVictory()) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'INSPECT_BUILDING': {
      if (!world) return;
      post({ type: 'BUILDING_INSPECTED', building: world.inspectBuilding(msg.buildingInstanceId) });
      break;
    }
    case 'PLACE_BUILDING': {
      if (!world) return;
      const res = world.placeBuilding(msg.buildingId, msg.x, msg.y, msg.rotation);
      if (res.ok) emitDiff(world, res.diff);
      else post({ type: 'BUILD_REJECTED', buildingId: msg.buildingId, reason: res.reason });
      break;
    }
    case 'MOVE_BUILDING': {
      if (!world) return;
      const res = world.moveBuilding(msg.buildingInstanceId, msg.targetX, msg.targetY, msg.rotation);
      if (res.ok) {
        emitDiff(world, res.diff);
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'RENAME_ISLAND': {
      if (!world) return;
      const res = world.renameIsland(msg.islandId, msg.name);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: `✏ Insel benannt: „${res.name}“` });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'RENAME_WAREHOUSE': {
      if (!world) return;
      const res = world.renameWarehouse(msg.warehouseId, msg.name);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'BUILDING_INSPECTED', building: world.inspectBuilding(msg.warehouseId) });
        post({ type: 'ACTION_NOTICE', text: `✏ Kontor umbenannt: „${res.name}“` });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'PLACE_ROAD_LINE': {
      if (!world) return;
      const roadBid = msg.roadBuildingId ?? 15;
      const res = world.placeRoadLine(msg.startX, msg.startY, msg.endX, msg.endY, msg.clockwise, roadBid);
      if (res.ok) emitDiff(world, res.diff);
      else post({ type: 'BUILD_REJECTED', buildingId: roadBid, reason: res.reason });
      break;
    }
    case 'UPGRADE_BUILDING': {
      if (!world) return;
      const res = world.upgradeBuilding(msg.buildingInstanceId);
      if (res.ok) {
        emitDiff(world, res.diff);
        post({ type: 'BUILDING_INSPECTED', building: world.inspectBuilding(res.newBuildingId) });
        post({ type: 'ACTION_NOTICE', text: '⬆ Gebäude erfolgreich ausgebaut!' });
      } else {
        post({
          type: 'ACTION_NOTICE',
          text:
            res.reason === 'INSUFFICIENT_RESOURCES'
              ? 'Nicht genug Rohstoffe oder Gold für den Ausbau.'
              : 'Ausbau nicht möglich.',
          isError: true,
        });
      }
      break;
    }
    case 'DEMOLISH': {
      if (!world) return;
      const res = world.demolishAt(msg.x, msg.y);
      if (res.ok) emitDiff(world, res.diff);
      else post({ type: 'BUILD_REJECTED', buildingId: 0, reason: res.reason });
      break;
    }
    case 'FIND_ROAD_PATH': {
      if (!world) return;
      const path = world.pathfinder.findRoadPath(world.grid, msg.startX, msg.startY, msg.endX, msg.endY);
      post({ type: 'PATH_RESULT', path });
      break;
    }
    case 'UPGRADE_ALL_HOUSES': {
      if (!world) return;
      const res = world.upgradeAllReadyHouses(msg.islandId);
      if (res.upgraded > 0) {
        emitDiff(world, res.diff);
      }
      post({ type: 'ACTION_NOTICE', text: res.message, isError: res.upgraded === 0 });
      break;
    }
    case 'MOVE_SHIP': {
      if (!world) return;
      if (world.moveShip(msg.shipId, msg.targetX, msg.targetY)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SET_SHIP_ESCORT': {
      if (!world) return;
      const res = world.setShipEscort(msg.shipId, msg.targetShipId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      post({ type: 'ACTION_NOTICE', text: res.message, isError: !res.ok });
      break;
    }
    case 'SET_SHIP_PATROL': {
      if (!world) return;
      const res = world.setShipPatrol(msg.shipId, msg.targetX, msg.targetY);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      post({ type: 'ACTION_NOTICE', text: res.message, isError: !res.ok });
      break;
    }
    case 'BUILD_SHIP': {
      if (!world) return;
      const res = world.buildShip(msg.boatBuilderId, msg.unitTypeId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      } else {
        post({ type: 'BUILD_REJECTED', buildingId: 12, reason: res.reason });
      }
      break;
    }
    case 'REPAIR_SHIP': {
      if (!world) return;
      if (world.repairShip(msg.shipId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'ATTACK_SHIP': {
      if (!world) return;
      if (world.attackShip(msg.attackerShipId, msg.targetShipId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'ATTACK_BUILDING': {
      if (!world) return;
      if (world.attackBuilding(msg.attackerShipId, msg.targetBuildingId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'REPAIR_BUILDING': {
      if (!world) return;
      const diff = world.repairBuilding(msg.buildingInstanceId);
      if (diff) emitDiff(world, diff);
      break;
    }
    case 'TOGGLE_BUILDING_PAUSE': {
      if (!world) return;
      const diff = world.toggleBuildingPause(msg.buildingInstanceId);
      if (diff) {
        emitDiff(world, diff);
        post({ type: 'BUILDING_INSPECTED', building: world.inspectBuilding(msg.buildingInstanceId) });
      }
      break;
    }
    case 'SET_TAX_RATE': {
      if (!world) return;
      if (world.setTaxRate(msg.taxRate)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SET_UPGRADE_LOCK': {
      if (!world) return;
      if (world.setUpgradeLock(msg.locked)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SET_ARMY_STANCE': {
      if (!world) return;
      if (world.setArmyStance(msg.stance)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'COMMAND_ALL_SOLDIERS': {
      if (!world) return;
      if (
        world.commandAllSoldiers(
          msg.targetX,
          msg.targetY,
          msg.islandId,
          msg.targetUnitId,
          msg.targetBuildingId,
        )
      ) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      } else {
        post({ type: 'ACTION_NOTICE', text: 'Keine eigenen Soldaten auf dieser Insel verfügbar.', isError: true });
      }
      break;
    }
    case 'EMBARK_SOLDIERS': {
      if (!world) return;
      const res = world.embarkSoldiers(msg.shipId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: `⛵ ${res.count} Soldaten eingeschifft!` });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'DISEMBARK_SOLDIERS': {
      if (!world) return;
      const res = world.disembarkSoldiers(msg.shipId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: `⚔ ${res.count} Soldaten an Land gegangen!` });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'TRANSFER_SHIP_CARGO': {
      if (!world) return;
      const res = world.transferShipCargo(msg.shipId, msg.warehouseId, msg.resourceId, msg.amount);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'TRADE_SHIP_WITH_PARTNER': {
      if (!world) return;
      const res = world.tradeShipWithPartner(
        msg.shipId,
        msg.partnerKind,
        msg.partnerId,
        msg.resourceId,
        msg.amount,
      );
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'RECRUIT_SOLDIER': {
      if (!world) return;
      const res = world.recruitSoldier(msg.barracksId, msg.unitTypeId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      } else {
        post({ type: 'BUILD_REJECTED', buildingId: 53, reason: res.reason });
      }
      break;
    }
    case 'MOVE_GROUND_UNIT': {
      if (!world) return;
      if (world.moveGroundUnit(msg.unitId, msg.targetX, msg.targetY)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'ATTACK_GROUND_TARGET': {
      if (!world) return;
      if (world.attackWithGroundUnit(msg.attackerUnitId, msg.targetUnitId, msg.targetBuildingId)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SET_TRADE_ROUTE': {
      if (!world) return;
      if (world.setShipTradeRoute(msg.shipId, msg.route)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SET_WAREHOUSE_TRADE': {
      if (!world) return;
      if (world.setWarehouseTrade(msg.warehouseId, msg.resourceId, msg.mode, msg.limit)) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      }
      break;
    }
    case 'SELECT_SETTLEMENT': {
      if (!world) return;
      world.setActiveIslandId(msg.islandId);
      emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
      break;
    }
    case 'PAUSE': {
      world?.loop.setPaused(msg.paused);
      break;
    }
    case 'SET_SPEED': {
      restartTimer(msg.multiplier);
      break;
    }
    case 'EXPORT_SAVE': {
      if (!world) return;
      const snapshot = world.exportSnapshot(msg.mapId);
      post({ type: 'SAVE_EXPORTED', requestId: msg.requestId, snapshot });
      break;
    }
    case 'IMPORT_SAVE': {
      try {
        world = SimWorld.fromSnapshot(msg.snapshot, msg.mapData, msg.gameData);
        hadUnitsLastTick = false;
        emitReady(world);
        restartTimer(1);
      } catch (err) {
        post({ type: 'LOAD_FAILED', reason: err instanceof Error ? err.message : String(err) });
      }
      break;
    }
    case 'TRIGGER_FIRE': {
      if (!world) return;
      const res = world.triggerFire(msg.buildingInstanceId);
      if (res.updatedBuildings.length > 0) {
        emitDiff(world, {
          addedBuildings: [],
          updatedBuildings: res.updatedBuildings,
          removedBuildingIds: [],
          claimedTiles: [],
        });
      }
      break;
    }
    case 'TRIGGER_PLAGUE': {
      if (!world) return;
      const res = world.triggerPlague(msg.buildingInstanceId);
      if (res.updatedBuildings.length > 0) {
        emitDiff(world, {
          addedBuildings: [],
          updatedBuildings: res.updatedBuildings,
          removedBuildingIds: [],
          claimedTiles: [],
        });
      }
      break;
    }
    case 'SET_DIPLOMACY': {
      if (!world) return;
      if (world.setDiplomacyAction(msg.factionId, msg.action)) {
        emitDiff(world, {
          addedBuildings: [],
          updatedBuildings: [],
          removedBuildingIds: [],
          claimedTiles: [],
        });
      }
      break;
    }
    case 'RESPOND_DIPLOMACY_PROPOSAL': {
      if (!world) return;
      if (world.respondToDiplomacyProposal(msg.proposalId, msg.accept)) {
        emitDiff(world, {
          addedBuildings: [],
          updatedBuildings: [],
          removedBuildingIds: [],
          claimedTiles: [],
        });
      } else {
        post({
          type: 'ACTION_NOTICE',
          text: 'Nicht genug Gold oder Angebot bereits abgelaufen.',
          isError: true,
        });
      }
      break;
    }
    case 'INIT_MULTIPLAYER': {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      world = new SimWorld(
        msg.seed,
        msg.mapData,
        msg.gameData,
        false,
        null,
        msg.enforceTierUnlocks ?? true,
        {
          difficulty: msg.difficulty ?? 'normal',
          enableConstructionSites: msg.enableConstructionSites ?? true,
          enforceStorageLimits: msg.enforceStorageLimits ?? true,
          enforceFertilities: msg.enforceFertilities ?? true,
          enableFiniteDeposits: msg.enableFiniteDeposits ?? true,
          enableTreeRegrowth: msg.enableTreeRegrowth ?? true,
          ...(msg.matchSettings ? { matchSettings: msg.matchSettings } : {}),
          humanPlayers: msg.humanPlayers,
          localPlayerId: msg.localPlayerId,
        },
      );
      hadUnitsLastTick = false;
      lastCompletedLockstepTurn = -1;
      emitReady(world);
      break;
    }
    case 'STEP_LOCKSTEP_TURN': {
      if (!world) return;
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      const mergedDiff: MutationDiff = {
        addedBuildings: [],
        updatedBuildings: [],
        removedBuildingIds: [],
        claimedTiles: [],
      };
      let anyChanged = false;

      // 1. Execute all synchronized commands in canonical batch order
      for (const batch of msg.batches) {
        for (const cmd of batch.commands) {
          const res = world.executeMultiplayerCommand(batch.factionId, cmd);
          if (res.ok) {
            anyChanged = true;
            for (const a of res.diff.addedBuildings) mergedDiff.addedBuildings.push(a);
            for (const u of res.diff.updatedBuildings) mergedDiff.updatedBuildings.push(u);
            for (const r of res.diff.removedBuildingIds) mergedDiff.removedBuildingIds.push(r);
            for (const c of res.diff.claimedTiles) mergedDiff.claimedTiles.push(c);
          }
          if (batch.factionId === world.localPlayerId) {
            if (res.rejected) {
              post({
                type: 'BUILD_REJECTED',
                buildingId: res.rejected.buildingId,
                reason: res.rejected.reason,
              });
            } else if (res.notice) {
              post({
                type: 'ACTION_NOTICE',
                text: res.notice,
                ...(res.isError ? { isError: true } : {}),
              });
            }
          }
        }
      }

      // 2. Step exact lockstep ticks
      const ticks = Math.max(1, msg.ticksPerTurn);
      let lastUnitSnapshot: Float32Array | null = null;
      let lastTick = world.loop.getTick();
      for (let i = 0; i < ticks; i++) {
        const step = world.stepTick();
        lastTick = step.tick;
        lastUnitSnapshot = step.unitSnapshot;
        if (step.stateChanged) anyChanged = true;
        for (const a of step.addedBuildings) mergedDiff.addedBuildings.push(a);
        for (const u of step.updatedBuildings) mergedDiff.updatedBuildings.push(u);
        for (const r of step.removedBuildingIds) mergedDiff.removedBuildingIds.push(r);
        for (const c of step.claimedTiles) mergedDiff.claimedTiles.push(c);
      }
      lastCompletedLockstepTurn = msg.turn;

      if (lastUnitSnapshot && (lastUnitSnapshot.length > 0 || hadUnitsLastTick)) {
        hadUnitsLastTick = lastUnitSnapshot.length > 0;
        post(
          { type: 'UNIT_SNAPSHOT', tick: lastTick, units: lastUnitSnapshot },
          [lastUnitSnapshot.buffer],
        );
      }

      const fires = world.getActiveFires();
      const plagues = world.getActivePlagues();
      if (anyChanged || fires.length > 0 || plagues.length > 0 || msg.turn % 2 === 0) {
        emitDiff(world, mergedDiff);
      }
      post({ type: 'TICK_ACK', tick: lastTick });
      post({
        type: 'TURN_DONE',
        turn: msg.turn,
        tick: lastTick,
        stateHash: world.computeStateHash(),
      });
      break;
    }
    case 'REQUEST_MP_SNAPSHOT': {
      if (!world) return;
      const snapshotTurn = lastCompletedLockstepTurn >= 0 ? lastCompletedLockstepTurn + 1 : msg.turn;
      post({
        type: 'MP_SNAPSHOT_READY',
        targetPeerId: msg.targetPeerId,
        turn: snapshotTurn,
        snapshot: world.exportSnapshot(msg.mapId),
      });
      break;
    }
    case 'SET_ISLAND_SPECIALIZATION': {
      if (!world) return;
      const res = world.setIslandSpecialization(msg.islandId, msg.specialization);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'START_EXPEDITION': {
      if (!world) return;
      const res = world.startExpedition(msg.shipId, msg.kind);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'RESOLVE_EXPEDITION_CHOICE': {
      if (!world) return;
      const res = world.resolveExpeditionChoice(msg.expeditionId, msg.choiceIndex);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'EQUIP_SHIP_ITEM': {
      if (!world) return;
      const res = world.equipShipItem(msg.shipId, msg.itemId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'EQUIP_ISLAND_ITEM': {
      if (!world) return;
      const res = world.equipIslandItem(msg.islandId, msg.itemId);
      if (res.ok) {
        emitDiff(world, { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] });
        post({ type: 'ACTION_NOTICE', text: res.message });
      } else {
        post({ type: 'ACTION_NOTICE', text: res.reason, isError: true });
      }
      break;
    }
    case 'APPLY_MP_SNAPSHOT': {
      try {
        if (timerId !== null) {
          clearInterval(timerId);
          timerId = null;
        }
        world = SimWorld.fromSnapshot(msg.snapshot, msg.mapData, msg.gameData, msg.localPlayerId);
        hadUnitsLastTick = false;
        lastCompletedLockstepTurn = msg.turn !== undefined ? msg.turn - 1 : -1;
        emitReady(world);
      } catch (err) {
        post({ type: 'LOAD_FAILED', reason: err instanceof Error ? err.message : String(err) });
      }
      break;
    }
  }
};
