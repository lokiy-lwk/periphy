# Mouse styles

Each file here builds one mouse body style. `device.json` picks it with `"model": { "style": "<name>" }`.
`index.ts` registers them (do not edit it to add a style without also adding it to `src/shared/model3d.ts` and
`schemas/device.schema.json`).

## Contract

```ts
export function build(shape: Shape): ModelResult   // see ../types.ts
```

- Original designs only: archetypes (ergonomic right-handed, symmetrical, perforated lightweight, MMO side grid,
  fingertip, vertical). Never copy a real product's exact shape, logo, branding or proportions measured from one.
- Units: the classic model (`../mouse.ts`) is about 12 long; keep the same scale. Mouse sits on y = 0, roughly centred.
  Nose (front, buttons) points to -z or +z consistently with `../mouse.ts`, and use a `view` that shows the
  three-quarter top view from behind-left like the classic one does.
- Read `shape` params with `num/flag/pick` from `../types.ts` (`length`, `width`, `height`, `humpPosition`,
  `sideButtons`, `underglow`), with sensible defaults for the style.
- Materials: reuse `../materials.ts` (`SHELL`, `SOFT`, `KEYCAP`, `RUBBER`, `GROOVE`, `METAL`, `LIGHT`).
- Lighting: every LED is a `LIGHT()` material. Put each one in `lights` AND in `zoneLights` under its zone id:
  `logo`, `wheel`, `underglow`, `left`, `right`, `front`, `back`, `dpi` (use the ones the style has). The app colours
  each zone from the device's per-zone lighting, so accurate zones = accurate preview.
- Performance: one draw call per repeated part where possible (InstancedMesh / merged geometry), < 150k triangles,
  no textures loaded from disk (procedural only).

## Check your work

`npm run gallery -- <style>` builds and saves `out/gallery/<style>.png` (zones in distinct test colours:
logo red, wheel green, underglow blue, left yellow, right purple, dpi white, front cyan, back orange).
`npm run gallery` renders all styles side by side. `npm run typecheck` must pass.
