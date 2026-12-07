# Timberborn Map Inspector

A browser tool for inspecting and debugging Timberborn `.timber` maps. Everything runs client-side: the file never leaves your browser.

- 3D voxel view of the terrain with every entity placed on it (trees, bushes, ruins, water sources, storage, starting location).
- Click any entity, or pick it from the searchable list, to see its position, footprint and every serialized component.
- Water sources get a dedicated card: specified vs current strength and the water, moisture and contamination of the column under them.
- Timers: any time-like numeric field (detonation time, delays, cooldowns, ...) is collected and shown as `day N, HH:MM`, relative to the game clock when the file has one (saves).
- Issues: version mismatches, duplicate ids, entities outside the map, buried or floating objects, unexpected layer counts.
- Color the terrain by water depth, soil moisture, contamination or evaporation when the file has that state.

## File format support

The parser in `src/parser` reads the zip, then picks a terrain adapter by shape:

| Adapter | Files |
| --- | --- |
| `voxels` | Update 7 and later (`TerrainMap.Voxels`, 23 layers in 1.0) |
| `heightmap` | Pre-Update 7 (`TerrainMap.Heights`) |

A bare `world.json` also loads. Saves go through the same parser (`kind: 'save'`, game clock, timers); the UI is built for maps first.

## Development

```sh
npm install
npm run dev      # dev server
npm test         # parser tests against the bundled Practice Valley map
npm run build    # type-check and build to dist/
npm start        # serve dist/ with server.mjs (PORT, default 4173)
```

The sample map in `public/samples/practice-valley.timber` was made with game version 1.0.13.1.
