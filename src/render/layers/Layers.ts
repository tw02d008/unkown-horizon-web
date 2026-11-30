import { CompositeTilemap } from '@pixi/tilemap';
import { Container } from 'pixi.js';
import { patchTilemapPipeUniforms } from './patchTilemapPipe';

export interface RenderLayers {
  root: Container;
  water: Container;
  waterTilemap: CompositeTilemap;
  coast: Container;
  coastTilemap: CompositeTilemap;
  terrain: Container;
  terrainTilemap: CompositeTilemap;
  territory: Container;
  decal: Container;
  entity: Container;
  particle: Container;
  overlay: Container;
}

export function createRenderLayers(): RenderLayers {
  patchTilemapPipeUniforms();

  const root = new Container({ label: 'world-root' });
  const water = new Container({ label: 'layer-water' });
  const waterTilemap = new CompositeTilemap();
  water.addChild(waterTilemap);

  const coast = new Container({ label: 'layer-coast' });
  const coastTilemap = new CompositeTilemap();
  coast.addChild(coastTilemap);

  const terrain = new Container({ label: 'layer-terrain' });
  const terrainTilemap = new CompositeTilemap();
  terrain.addChild(terrainTilemap);

  const territory = new Container({ label: 'layer-territory' });
  const decal = new Container({ label: 'layer-decal' });
  const entity = new Container({ label: 'layer-entity', sortableChildren: true });
  const particle = new Container({ label: 'layer-particle' });
  const overlay = new Container({ label: 'layer-overlay' });

  root.addChild(water, coast, terrain, territory, decal, entity, particle, overlay);
  return {
    root,
    water,
    waterTilemap,
    coast,
    coastTilemap,
    terrain,
    terrainTilemap,
    territory,
    decal,
    entity,
    particle,
    overlay,
  };
}
