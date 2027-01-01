# SPACE architecture

> Reference for reviewers. It describes how the app is meant to work, so the code can be
> judged against it. Recommendations only; see the [disclaimer](DISCLAIMER.md).

## Folders

- `app/`: the software: `index.html`, `js/`, `css/`, `docs/`, `tests/`, `tools/`, `testcase/` and the dev server `serve.py`.
- `standard-library/`: the shared items. The app asks for `library/assets/…`; `serve.py` ›
  `translate_path` answers from this folder. Any other host must map `library/` to it the same way.
- `.github/` stays at the top because GitHub only reads it there.

## How to use this document

Each section has one or more diagrams and, under each, **Expected behaviour**: the rules the
code should follow, with the file and function that implement them (`file.js` › `functionName`).
A reviewer checks a change by reading the diagram, then the rules, then the code they name.

**Rule: when a change alters any behaviour described here, the same change must update the
diagram and its Expected behaviour.** A change that makes the code and this document disagree
is not finished. Where this document is unsure, it says "(to verify)"; settle those by reading
the code and remove the marker.

The app is plain JavaScript loaded as classic scripts (no build step). `index.html` loads the
files in `js/` in a fixed order and they share globals (`state`, `ZONE_DEFS`, `PRESETS`, and
objects such as `window.PlanSync`, `window.Boe`, `window.Engine`).

### Module map

| File | Responsibility | Layer |
|---|---|---|
| `brand.js` | The logo, drawn once: inline SVG for the page (`[data-brand]`), drawing operators for the PDF report, and the source of the files in `brand/` (`tools/build_brand.mjs`). Rules: [BRANDING.md](BRANDING.md). Loaded first. | UI & views |
| `data.js` | Empty catalogs filled at runtime: `ZONE_DEFS`, `PRESETS` (layout alternatives), `REGIONS`, `METRIC_DEFS` (score bars and weights). | core state |
| `state.js` | The `state` object, autosave / restore, unit and % helpers, analysis-room scope, shared sim obstacle helpers, furniture types, occupancy (IBC 1004.5), item types, `loadPreset`. | core state |
| `safety_rules.js` | The shared safety rules: item families (machine, safety, amenity, building, furniture), fire classes A–K and extinguisher ratings with NFPA 10 travel distances, hot-work / arc-flash / fume-capture flags, eyewash and capture reach. Code checks, the Rules panel, the fire and fume heatmaps, work zones and the Edit plan panel all read it. | simulation |
| `plan_sync.js` | Bridge between the engine's feet model and the % store: frame (feet ↔ %), engine walls / rooms / doors → structural defs, element read / write in feet, store snapshot for undo. | core state |
| `plans.js` | Several floor plans per project: stash / swap the shown plan's data, per-plan scores, save / export / import of all plans. | core state |
| `projects.js` | Several projects per browser (localStorage index + snapshots), project switching by reload, page routes (`#/projects`, `#/equipment`, `#/assets`, `#/library`, `#/layout`). | core state |
| `engine.js` | "Edit plan": the feet-native SVG editor for walls, rooms, doors, windows and items; selection, snapping, layout lock, duplicate / delete, undo. | plan editing |
| `plan_render.js` | One SVG renderer for rooms, walls, openings and dimensions, used by Edit plan and the main stage; wall / window kinds and their STC. | plan editing |
| `walldraw.js` | Older wall / floor drawing editor that outputs polygon structural elements (still loaded). | plan editing |
| `fpb_bridge.js` | Older embedded Floor Plan Builder (iframe) and its converter to structural elements (still loaded). | plan editing |
| `workstations.js` | Workstations: a saved arrangement of ordinary items that is moved and duplicated as one; copies stay in step unless one is made a variant; saved to and placed from a library as a kit (see [Workstations](#workstations)). | plan editing |
| `boe.js` | The equipment list (bill of equipment) as a view over the element store: list rooms, tags, status, tables carrying items, place automatically, list parsing and library matching, asset list rows. | equipment & library |
| `import_list.js` | The Import list dialog: paste or open a list, review matches, add everything in one undoable step. | equipment & library |
| `asset_library.js` | Standard / My / imported libraries, asset ↔ def conversion, version pins, update review, saving to the standard library through the dev server, workstation kits. | equipment & library |
| `library_manager.js` | The `#/library` page, one item's info dialog (with the version picker), and the "Library changes" review dialog. | equipment & library |
| `contribute.js` | The `#/contribute` page: tick items made here or changed, download a .zip of their files, upload steps and pull request text for GitHub. | equipment & library |
| `sim_ada.js` | ADA heatmap: occupancy grid, distance transform, 36 / 44 in corridor classes, door widths. | simulation |
| `sim_egress.js` | Egress heatmap: walking distance from exits (8-neighbour Dijkstra `simWalkDistance`), exit capacity, dead ends. | simulation |
| `sim_fire.js` | Fire heatmap: hazard radius by flammability, reduced inside extinguisher reach (its longest NFPA 10 class distance, `SafetyRules.extReachFt`). | simulation |
| `sim_fumes.js` | Fumes heatmap: plume radius by fume rating, reduced inside the reach of running hoods / extractors (`SafetyRules.isCapture`, `isRunning`). | simulation |
| `sim_noise.js` | Noise heatmap: inverse-square from each source's level at 1 m, wall STC losses, expected energy weighted by usage share. | simulation |
| `sim_workzones.js` | Work zones: operator / maintenance / kickback / usable / activity zones, kiosks and displays; rows, Issues and the Zones heatmap. | simulation |
| `sim_checks.js` | Code checks: the heatmaps as numbers against published limits (egress, ADA, fire, eyewash, noise, fumes), with the occupant load. | simulation |
| `sim_traffic.js` | Traffic datasets (sign-in logs), time-lapse heatmaps, and the "Expected traffic" level used by the score. | simulation |
| `engine_rules.js` | The Checks in the Edit plan inspector (nothing selected): quick straight-line versions of the code checks on the shared safety rules (fire classes, eyewash, fume capture), plus clearance (editable gap, `state.engineRules`), noise and PPE. | simulation |
| `report.js` | Report (PDF): runs every floor plan and heatmap, draws each heatmap over the plan, and writes the PDF itself (score, issues, code checks, work zones, equipment list). | UI & views |
| `scoring.js` | `evaluate()`: Issues (flags), the eight score bars, the gate (pass / check / fail) and the score. | simulation |
| `sim_score_bridge.js` | Reference copy of the sim result cache and advisory penalties; not loaded (the code is inlined in `sim_ui.js`). | simulation |
| `sim_eval.js` | Headless objective vector `{ada, egress, noise}` for a candidate layout, used by MOSA. | optimization |
| `sim_mosa.js` | "Explore trade-offs": multi-objective simulated annealing, Pareto front, time-sliced and cancellable. | optimization |
| `sim_optimizer.js` | Earlier MOSA optimizer; not loaded by `index.html` (unwired). | optimization |
| `optimize.js` | "Quick arrange": single-objective simulated annealing on the full score, with confirm / revert. | optimization |
| `sim_ui.js` | Sim canvases, Run buttons, result cards, live re-run, the MOSA results table. | UI & views |
| `render.js` | Draws the main Layout & analysis stage, sidebar, Issues and score card; ends every render with an autosave. | UI & views |
| `controls.js` | Wiring of the top bar and panels; layout alternatives (add / rename / delete); project export / import; floor-plan image import. | UI & views |
| `modals.js` | Scale calibration, Element Builder (incl. the table / shelf form), older structural and amenity builders. | UI & views |
| `project_views.js` | Equipment and Asset list pages; shared `changed()`, `undoPoint()` and toast-with-Undo. | UI & views |
| `measure.js` | Two-point measuring tool on the stage. | UI & views |
| `shell.js` | Top-bar drop-down menus and the View menu. | UI & views |
| `init.js` | Boot sequence; opens / closes Edit plan (`openLayoutEngine`). | UI & views |

## Architecture overview

```mermaid
flowchart TD
  HTML["index.html: script order"] --> DATA["data.js / state.js: state, ZONE_DEFS, PRESETS"]
  DATA --> STORE[("Element store: defs + state.zones (stage %)")]
  ENG["engine.js: Edit plan (feet)"] <--> SYNC["plan_sync.js: feet ↔ %"]
  SYNC <--> STORE
  PLANS["plans.js / projects.js: floor plans, projects"] --> DATA
  BOE["boe.js / asset_library.js: equipment list, library"] --> STORE
  STORE --> SIMS["sim_*.js: ADA, egress, noise, fire, fumes, work zones, traffic"]
  SIMS --> CHECKS["sim_checks.js: code checks"]
  CHECKS --> SCORE["scoring.js: evaluate()"]
  SIMS --> SCORE
  SCORE --> OPT["optimize.js / sim_mosa.js + sim_eval.js"]
  OPT --> STORE
  SCORE --> VIEWS["render.js, sim_ui.js, project_views.js"]
  VIEWS --> SAVE[("localStorage + IndexedDB")]
```

Expected behaviour:

- There is one element store. Edit plan, the main stage, the equipment list, the sims, the score
  and both optimizers read and write the same defs and `state.zones`; none keeps its own copy of
  item positions (`plan_sync.js` › `elements`, `writeElement`; `boe.js` header).
- Edit plan owns walls, rooms, doors and windows (`state.engineModel`); they reach the rest of the
  app only through `plan_sync.js` › `sync`.
- Every simulation, the code checks and the score run on the floor plan shown only
  (`state.js` › `allZoneDefs` filters by `Plans.onActive`).
- `evaluate()` is the single place the score and gate are computed (`scoring.js` › `evaluate`).
- `render()` ends with `saveAppState()` (debounced 300 ms), so any visible change is autosaved
  (`render.js`, `state.js` › `saveAppState`).

### Boot

```mermaid
sequenceDiagram
  participant B as Browser
  participant I as init.js
  participant P as projects.js
  participant S as state.js
  participant PS as plan_sync.js
  participant E as scoring.js
  B->>I: DOMContentLoaded
  I->>P: Projects.boot() (index exists, or the open workspace becomes a project)
  I->>S: loadAppState() (else loadPreset("current"))
  I->>I: wire controls, sims, traffic, editors, shell
  I->>S: restoreFloorPlanFromIdb() if the image is only flagged
  I->>PS: sync({render:false})
  I->>E: evaluate(), render()
  I->>P: Projects.start() (pending new project, then route)
  I->>I: AssetLibrary.loadStarter() then fillMissingZones()
```

Expected behaviour:

- `loadAppState` mutates `ZONE_DEFS`, `PRESETS`, `REGIONS` in place and forces the old global
  `state.activeUse` to `false` (`state.js` › `loadAppState`).
- Edit plan is mounted lazily on first open (`init.js` › `openLayoutEngine`); closing it runs
  `PlanSync.sync()` so the main stage shows the latest plan (`init.js` › `closeLayoutEngine`).

## Data model

```mermaid
erDiagram
  PROJECT ||--|{ FLOOR_PLAN : "state.plans.list"
  PROJECT ||--|{ ALTERNATIVE : "PRESETS"
  PROJECT ||--o{ LIST_ROOM : "state.boe.rooms"
  PROJECT ||--o{ ITEM_DEF : "customElements / amenityElements / ZONE_DEFS"
  FLOOR_PLAN ||--|| ENGINE_MODEL : "state.engineModel or stash"
  ENGINE_MODEL ||--o{ PLAN_ROOM : "rooms"
  ENGINE_MODEL ||--o{ STRUCT_DEF : "PlanSync.toStructural"
  ITEM_DEF ||--o| ZONE : "state.zones[id]"
  ALTERNATIVE ||--o{ ZONE : "PRESETS[k].zones"
  LIST_ROOM |o--o| PLAN_ROOM : "planRoom"
  ITEM_DEF }o--o| LIST_ROOM : "boeRoom"
  ITEM_DEF }o--o| ITEM_DEF : "boeOn (table)"
  ITEM_DEF }o--o| ASSET_PIN : "library.assetId@rev"
  ITEM_DEF {
    string id PK
    string elementClass "tool, amenity, furniture, structural"
    number wReal "real width"
    number hReal "real depth"
    string typeId "copies share it"
    object library "assetId, library, rev, skipRev"
    string boeRoom
    string boeOn
    string tag "e.g. WS-03"
    array alts "alternatives it is listed on"
  }
  ZONE {
    number x "stage %"
    number y "stage %"
    number w "stage %"
    number h "stage %"
    number rotation
    bool included "on the plan"
    bool activeUse
    bool locked
    string plan "floor plan id"
  }
  ENGINE_MODEL {
    object nodes "id to x,y in ft"
    array walls "a, b, thick, type"
    array openings "wall, t, w, kind, exit"
    array rooms "nodes, name, occUse"
    bool layoutLocked
    string unit
  }
```

Expected behaviour:

- **Defs** live in four arrays: `ZONE_DEFS` (bundle built-ins), `state.customElements` (tools,
  furniture), `state.amenityElements` (safety items), `state.structuralElements` (walls, doors,
  floors). `allZoneDefsAll()` is all of them; `allZoneDefs()` is those of the floor plan shown
  (`state.js`).
- **One zone per def.** A second copy of an item on the plan is a new def (copied), never a
  second zone (`plan_sync.js` › `placeDef`, `_duplicateDef`).
- A zone's `x, y, w, h` are % of the stage; `included === false` means "on the list, not on the
  plan" (To place) (`boe.js` header, `boe.js` › `placed`).
- Each item keeps its real size in `wReal / hReal / realUnit`, so a scale change refits its %
  size (`state.js` › `refitElementsToScale`; written by `plan_sync.js` › `writeElement`).
- **Alternatives** (`PRESETS[key].zones`) store position, rotation, `included` and `plan` per item;
  the shown one lives in `state.zones` and is copied back before saving or switching
  (`state.js` › `_snapshotPresetZones`, `loadPreset`). `activeUse` and `locked` are not stored per
  alternative: `loadPreset` resets `activeUse` to false and `locked` to `def.fixed` (to verify
  whether intended).
- `def.alts` lists the alternatives whose equipment list an item is on; missing means every
  alternative (older projects). New items get `[state.preset]` (`boe.js` › `stampNew`).
- **Item type:** `itemTypeKey(d)` is `d.typeId`, else the library `assetId`, else the label without
  copy numbers. Copies group by it in lists. Resizing one copy of a type, or changing a type setting
  with "Only this one" in its panel, gives it its own `typeId` and detaches it from the library item
  (`library.derivedFrom`) (`state.js` › `forkItemType`, called by `noteItemResized`).
- **Engine structure → defs:** ids are `eng_<roomId>`, `eng_<wallId>_<k>`, `eng_<openingId>`, with
  `rawDraw.source = "engine"`; walls are split at openings; doors get `blocksMovement:false`,
  `clearWidthFt`, and `cat:"exit"` when marked as exits; windows block; construction lines block
  nothing and have STC 0; `included` and `activeUse` survive a re-sync (`plan_sync.js` ›
  `toStructural`, `sync`).
- **Library provenance:** `def.library = { assetId, library, rev }`; `state.assetPins["lib/id@rev"]`
  keeps the library item as it was when placed (`asset_library.js` › `pinAsset`, `pinOf`).

### Feet ↔ stage % mapping

```mermaid
flowchart LR
  F["Engine feet (x, y, w, h, rot)"] -->|"ftToZone"| Z["Zone % of stage"]
  Z -->|"zoneToFt"| F
  FR{"Frame mode"} -->|"image + scale"| IM["image: origin 0,0, feet = stage feet"]
  FR -->|"no image"| FIT["fit: stage = plan extent + 3 ft, 24 px/ft"]
  FIT --> GROW["ensureFrame grows only, re-maps other zones"]
```

Expected behaviour:

- `PlanSync.frame()` is `null` without a scale; then nothing can be placed or simulated
  (`plan_sync.js` › `frame`).
- Image mode: an imported, calibrated image fixes the stage; items are clamped onto it by their
  rotated extent (`plan_sync.js` › `writeElement`).
- Fit mode: the stage grows (never shrinks) to contain the plan and anything placed, with a 3 ft
  margin and at least 40 × 30 ft; when it grows, every non-engine zone is re-mapped so it keeps its
  real position (`plan_sync.js` › `ensureFrame`).
- Writing an element in multi-plan projects sets `zone.plan` to the shown plan
  (`plan_sync.js` › `writeElement`).
- **Rescale the building** (wall panel › Shape › "Scale off? Rescale the building from this wall";
  Drawing ▾ › Rescale the building…; `engine.js` › `rescaleBuilding(k)`, `Engine.rescaleBuilding`): k = the
  wall's true length / its drawn length. Every node moves toward the nodes' top-left corner by k (walls,
  rooms, curved walls); openings keep `w` (their `t` along the wall is unchanged) and walls their thickness.
  Items keep their size: each moves with the floor, and a workstation member, an item on a table and a chair
  at its table keep their offset from their lead item (station anchor / table). Then `persist`,
  `PlanSync.sync`, and each item is written back in feet (`saveEl`). One `commit()`: Ctrl+Z undoes it.
  A floor-plan image is not changed (recalibrate it separately).
- **Library bar** in the item panel (under the title, every tab; `engine.js` › `libBarHtml`, handlers
  `#eng-libUpd`, `#eng-libReview`, `#eng-libSave`, `#eng-libPub`) for a standard-library item:
  - a newer library version → **Update all n copies to vN** (`AssetLibrary.updates` row →
    `applyUpdate`; values changed only in this project are kept) or Review… (`LibraryManager.reviewUpdates`);
  - changed here (`changedFromLibrary`) → **Save as vN+1** (the Record tab's `#eng-eStd` save; then
    every other copy takes the new version) or **Publish…** (ticks `edit:<id>` in `Contribute._S.sel`
    and opens `#/contribute`);
  - otherwise one line: "same as the library".
- Operator zones drawn in the Element Builder replace `zoneSpec` (`modals.js` › `saveCustomElement`:
  dropped when the saved operator zones differ from the old ones by more than ½ % of the footprint), so
  a library item edited there keeps the zone drawn instead of rebuilding the old sides. After a save to
  the standard library, `library_manager.js` › `saved` offers "Update them…" (`reviewUpdates`) when items
  in this project still use the older version.
- A table / shelf's usable zone is regenerated from `def.zoneSpec` whenever it is resized, so the
  depth stays in feet (`plan_sync.js` › `writeElement`, `state.js` › `furnitureZonesFromSpec`).

## Projects, floor plans and persistence

```mermaid
flowchart TD
  R["render() / edits"] --> SAS["saveAppState (debounce 300 ms)"]
  SAS --> W["_writeAppState: snapshot ZONE_DEFS, PRESETS, REGIONS, state"]
  W --> LS[("localStorage space.v1.app: open project")]
  W --> IMG{"floor-plan image stored in IndexedDB?"}
  IMG -->|"yes"| FLAG["save dataUrlInIdb flag only"]
  IMG -->|"not yet"| PUT["inline now, _idbPut, then re-save"]
  LS --> IDX[("space.projects.v1: index + card meta")]
  OTHER[("space.project.{id}: other projects")]
  IDB[("IndexedDB space-v3 / blobs")]
  PUT --> IDB
```

Expected behaviour:

- The open project's workspace is `localStorage["space.v1.app"]`; other projects are
  `space.project.<id>`; the index is `space.projects.v1` (`projects.js` header).
- No save happens while a project switch is in progress (`window.__spaceSwitching`)
  (`state.js` › `_writeAppState`).
- Floor-plan images go to IndexedDB under their own key (`fp.idbKey`, `img:<id>`, or the legacy
  `floorPlan`); the snapshot keeps the image inline until the IndexedDB write succeeded, so nothing
  is lost if IndexedDB fails (`state.js` › `_importsForSave`, `storePlanImage`).
- Saved per snapshot: element defs, alternatives, zones, scale, engine model, plan frame, floor
  plans (`Plans.forSave`), equipment list (`state.boe`), pins, traffic datasets, code-check
  settings, rule thresholds, weights and UI settings (`state.js` › `_writeAppState`).
- Browser preferences outside the project: `space.myLibrary`, `space.engWallSnap`,
  `space.engLockAngles`, `space.engLayers`, `space.boeAutoMove`, `space.theme`,
  `space.disclaimerAck`.

### Switching projects

```mermaid
sequenceDiagram
  participant U as User
  participant P as projects.js
  participant LS as localStorage
  participant DB as IndexedDB
  U->>P: open(id)
  P->>P: __spaceSwitching = true
  P->>LS: saveAppStateNow(), copy space.v1.app to space.project.{active}
  P->>DB: _imgOut: copy "floorPlan" to "floorPlan:{active}"
  P->>LS: copy space.project.{id} to space.v1.app, remove it
  P->>DB: _imgIn: "floorPlan:{id}" to "floorPlan"
  P->>LS: index.active = id
  P->>U: location.reload()
```

Expected behaviour:

- The outgoing workspace is written before the incoming one replaces it; a full storage aborts the
  switch with a message (`projects.js` › `_stashActive`, `open`).
- New project: stash the open one, clear the live workspace, record `space.newProject` in
  sessionStorage, reload; `Projects.start` then sets one alternative, an empty list and the name,
  and applies a project file if one was chosen (`projects.js` › `create`, `start`).
- A route other than `#/projects` with no open project makes the workspace on screen a project
  (`projects.js` › `route`). `#/rooms` redirects to `#/equipment`.
- `_imgOut / _imgIn / remove` move only the legacy `floorPlan` key; images stored under `img:<id>`
  keys are shared by key and are not deleted with a project (to verify).

### Floor plans

```mermaid
flowchart LR
  A["switchTo(id)"] --> B["snapshot preset zones"]
  B --> C["cur.stash = _takeActive(): scale, frame, engineModel, rooms scope, field readings, image meta"]
  C --> D["_putActive(next.stash)"]
  D --> E["_afterSwap: stage image, Engine.reload, refit, PlanSync.sync"]
  E --> F["evaluate, render, picker, save"]
  F --> AS{"autoScore: a drawn plan without a score?"}
  AS -->|"yes, once per configuration"| SA["scoreAll: switch through quietly, then back"]
  FB["Facility ↻ button"] --> SA
```

Expected behaviour:

- Exactly one floor plan's data is in the live globals; the others are in
  `state.plans.list[i].stash` (`plans.js` header).
- Item defs, the equipment list, alternatives and traffic are project-wide; each zone records the
  plan it stands on (`zone.plan`; missing = the first plan) (`plans.js` › `planOfZone`, `onActive`).
- Items not on any plan (To place) show on every plan (`plans.js` › `onActive`).
- Engine ids stay unique across plans: the uid counter continues from the highest (`plans.js` ›
  `_putActive`).
- Removing a plan puts its items back to To place in every alternative and needs at least two plans
  (`plans.js` › `remove`).
- Facility (project) score for an alternative = rounded mean of the plans' last scores, ignoring
  empty plans (nothing drawn); FAIL if any plan fails; `null` until every drawn plan has a score
  (`plans.js` › `projectScore`).
- Drawn plans without a score are scored automatically after the picker renders, once per
  configuration and set of missing plans per session; the Facility ↻ chip scores them all again;
  `scoreAll` doesn't re-enter (`plans.js` › `autoScore`, `scoreAll`).
- The picker's ··· menu stops the click so the shell's close-all-menus handler doesn't close it
  again (`plans.js` › `wire`); shell menus that would open past the window's edge open the other
  way (`shell.js` › `wireShell`, `.pm-flip`).

### Project export and import

```mermaid
flowchart TD
  X["exportProject"] --> SN["_snapshotPresetZones"]
  SN --> COL["Plans.collect: every plan + image read back from IndexedDB"]
  COL --> J["__project.json: elementDefs (no eng_*), zones, presets, plan, plans, boe, assetPins, traffic, codeChecks, workZoneMode"]
  I["applyProject"] --> RS["_resetForProject: clear defs, zones, rooms scope, boe.pendingImport"]
  RS --> EB["applyElementsBundle (eng_* skipped when a plan is present)"]
  EB --> PL{"project.plans?"}
  PL -->|"yes"| PA["Plans.importAll"]
  PL -->|"no"| OLD["applyConfig scale + _importPlan"]
  PA --> LP["PRESETS rebuilt, loadPreset(active)"]
  OLD --> LP
  LP --> FIN["activeUse / locked from zones, boe ready, evaluate, fillMissingZones"]
```

Expected behaviour:

- One file carries the whole project, every floor plan with its image embedded; the separate image
  file is only written when plans could not be collected (`controls.js` › `_exportProjectNow`).
- Engine-derived structural pieces (`eng_*`) are not exported as defs; they are rebuilt from the
  plan on import (`controls.js` › `_exportProjectNow`, `applyProject`).
- Import replaces the workspace (it does not merge) (`controls.js` › `_resetForProject`).
- The equipment list waits (`boe.pendingImport`) until the plan is in, so older projects get list
  rooms from their drawn rooms (`boe.js` › `reconcile`, `migrate`).
- `state.engineRules` is autosaved but not exported (to verify whether intended).

## Plan editing

```mermaid
stateDiagram-v2
  [*] --> Select
  Select --> Wall: W
  Select --> Curve: C
  Select --> Room: R
  Select --> Door: D
  Select --> Window: N
  Select --> Pan: H or Space
  Wall --> Select: finishWall
  Room --> Select: rectangle or click inside walls
  Door --> Select: placeOpening on a wall
  Window --> Select: placeOpening on a wall
  Select --> Placing: place(defId) or library asset
  Placing --> Placing: next of the same type from To place
  Placing --> Select: Esc
  Select --> Locked: setLayoutLock(true)
  Locked --> Select: setLayoutLock(false)
```

Expected behaviour:

- Wall, Curve, Room, Door and Window are the **Build** tools (the Build flyout on the rail); while the room layout is locked they
  are disabled and their keys only show a message (`engine.js` › `setLayoutLock`, `syncLock`,
  `onKey`).
- Locked: walls, corners, rooms, doors and windows cannot be picked, dragged, deleted or
  marquee-selected; items still can (`engine.js` › `hitAny`, `deleteSel`, `marqueeSelect`,
  `selectedNodeIds`). The lock is saved per floor plan (`engineModel.layoutLocked`;
  `engine.js` › `persist`).
- A closed wall loop (not construction lines) makes a room; a wall that ends on another wall or
  corner finishes at once and splits the room it crosses (`engine.js` › `finishWall`,
  `commitChain`).
- Room tool click (no drag) inside walls: the smallest closed face around the click becomes a room;
  wall ends resting mid-wall join it; stubs are ignored; an existing room is selected instead of
  duplicated (`engine.js` › `roomFromPoint`).
- Doors and windows are placed only by clicking a wall (`engine.js` › `placeOpening`).
- A new room is selected so its panel asks for its list room (`engine.js` › `newRoomDrawn`).

### Selecting, dragging and dropping

```mermaid
flowchart TD
  D["pointer down"] --> M{"modifier?"}
  M -->|"Shift / Ctrl on a thing"| T["toggle in selection"]
  M -->|"Shift on empty floor"| MQ["marquee adds"]
  M -->|"Ctrl-drag / Space / middle"| PAN["pan"]
  M -->|"none"| H{"hitAny"}
  H --> MODE{"Select or Drag? (M.moveOn)"}
  MODE -->|"Select (S)"| PICK["pick only: nothing moves; a drag shows a hint once"]
  MODE -->|"Drag (D): moved 4 px or more"| H2{"what was hit"}
  H2 -->|"selected, several"| MM["multimove: nodes + items"]
  H2 -->|"item"| LK{"locked?"}
  LK -->|"yes"| MSG["message, no move"]
  LK -->|"no"| EL["drag item + its riders, keeping the grab point under the cursor"]
  H2 -->|"node / wall / room / opening"| GEO["geometry drag with angle and wall locks"]
  H -->|"nothing"| SEL["clear + marquee"]
  EL --> WS["wallSnap unless Alt"]
  WS --> UP["pointer up: afterPlaced → Boe.afterPlace"]
```

Expected behaviour:

- **Select and Drag** (rail; keys S and D, V is also Select, P or H is Pan) are both the select
  tool (`M.tool` "select"); `M.moveOn` says which, remembered per browser (`space.engDrag`, default
  Drag; `setMoveOn`, `syncTool`). In Select a press picks things (stations first, as always) and
  nothing moves (`onMove` › `MOVE_DRAGS`); trying to drag shows a one-time hint after the release
  (`M._upFlash`). In Drag a press only starts moving after 4 px (`M._down`), and an item keeps the
  point you grabbed under the cursor (`M.drag.off`), so a click on an off-centre spot never jumps
  the item. The status bar says which mode is on.
- Items are hit before structure, and tables / shelves are drawn (and hit) under chairs and
  benchtop items (`engine.js` › `drawOrder`, `hitElement`).
- **Riders:** dragging one table / shelf moves and turns the unlocked benchtop items whose centre
  is on it (`engine.js` › `ridersOf`, `onMove` "element"). A multi-selection move does not carry
  riders that are not selected (`engine.js` › `onMove` "multimove").
- **Snap to walls** (on by default, Alt-drag skips): within about 1 ft of a wall face the item
  squares up to the wall (nearest quarter turn), sits flush, goes into a corner with a crossing
  wall; items with a front (approach / view zone, amenities) face into the room; construction
  lines are ignored (`engine.js` › `wallSnap`).
- After a placement or a drop, the item joins the list room of the room it lands in; if it lands in
  a room linked to another list room, Edit plan asks (or moves it, with Always move); a table that
  lands brings the items listed on it (`engine.js` › `afterPlaced`, `boe.js` › `afterPlace`).
- Placing from To place continues with the next unplaced item of the same type and list room
  (`engine.js` › `nextFromList`).
- Every item write goes through `PlanSync.writeElement`; the engine never keeps its own item list
  (`engine.js` › `saveEl`, `refreshEls`).

### Duplicate, delete and undo

```mermaid
flowchart LR
  DUP["Ctrl+D duplicateSel"] --> C1["commit()"] --> PD["PlanSync.placeDef: new def per copy, placed right of the group"]
  LDUP["Equipment list ··· › Duplicate (duplicateItem)"] --> LQ{"on the plan?"}
  LQ -->|"yes"| PD
  LQ -->|"no"| DD["PlanSync.duplicateDef: a copy on the list only"]
  DEL["Delete deleteSel"] --> C2["commit()"] --> K{"equipment-list item?"}
  K -->|"yes"| OFF["Boe.takeOff: off the plan, stays on the list"]
  K -->|"no"| RM["PlanSync.removeElement"]
  DEL --> WALLS["walls removed: rooms they divided merge, junctions heal"]
  Z["Ctrl+Z / Ctrl+Y"] --> HIST["M.hist / M.future: engine model + store snapshot"]
```

Expected behaviour:

- Duplicate copies only selected items (not walls); each copy is its own def with the original's
  `typeId`, a new label number, no tag and no `boeOn`, listed on the shown alternative only
  (`engine.js` › `duplicateSel`, `plan_sync.js` › `_duplicateDef`). Riders of a duplicated table are
  not copied unless selected.
- On the Equipment list, ··· › Duplicate (or "Add one more" on a grouped row) puts a copy beside a
  placed item, or adds a list-only copy of one not on the plan; a workstation's main table copies the
  whole station (`project_views.js` › `duplicateItem`, `plan_sync.js` › `duplicateDef`).
- A library item saved from a numbered copy keeps the base name, so copies placed from it are
  numbered once ("Bench 2", not "Bench 1 2") (`asset_library.js` › `defToAsset`, `addToProject`).
- Delete takes equipment-list items off the plan (To place); "Delete from the project" in the
  item's panel removes it from the list too (`engine.js` › `deleteSel`, `boe.js` › `takeOff`,
  `deleteItem`).
- Taking a table off the plan takes its riders off too and lists them on it (`boe.js` › `takeOff`).
- `PlanSync.removeElement` deletes custom / copied defs and only un-includes bundle defs.
- Every edit calls `commit()` first; undo restores the engine model and the element store together,
  including the plan frame and scale; history is capped at 100 and cleared on `reload` / `setModel`
  (`engine.js` › `snapshot`, `restore`, `commit`, `plan_sync.js` › `storeSnapshot`, `storeRestore`).
- Edits on the Equipment / Library pages use a separate one-step Undo in a toast
  (`project_views.js` › `undoPoint`, `toast`).

### Edit plan layout

Four columns: the **rail** (tools), the **Add drawer** (what to place), the plan, and the
**inspector** (what's selected). Mockup and the decisions behind it:
`docs/mockups/editor-panels.html`.

```mermaid
flowchart LR
  subgraph RAIL["Rail (railHtml)"]
    direction TB
    S["Select · Pan"] --- L["Lock · Duplicate · Delete"] --- A["＋ Add · Build ▸"]
  end
  subgraph DRAWER["Add drawer (renderDrawer)"]
    direction TB
    EQ["Equipment: list by room, workstations as one row, chairs at their table"]
    LIB["Library: family chips, one-line rows, ⓘ info"]
    TS["Build tool on → its settings (wall type + STC, thickness, door, window)"]
  end
  subgraph CANVAS["Plan"]
    direction TB
    PLAN["walls, rooms, items, layers"] --- PILL["Heatmap pill: Off · ADA · Egress · Noise · Fire · Fumes"]
  end
  subgraph INSP["Inspector (_renderProps)"]
    direction TB
    OV["nothing selected: plan overview (Checks · Rooms · Locked)"]
    ONE["one thing: its panel"]
    MANY["several: Arrange · Workstation · types"]
  end
  A -->|"Add toggles (space.engDrawer)"| DRAWER
  A -->|"Build flyout picks a tool"| TS
  DRAWER -->|"click a row, then the plan"| PLAN
  PLAN -->|"select"| INSP
```

Expected behaviour:

- **Rail** (`engine.js` › `railHtml`, the rail click handler in `buildChrome`): Select, Drag, Pan · Lock,
  Duplicate, Delete · Add, Build. Build opens a flyout with Wall, Curve, Room, Door and Window
  (`#eng-buildGrp`); while one is on, the Build button shows that tool and clicking it (or Esc)
  goes back to Select (`syncTool`, `buildBtnInner`). Keys W, C, R, O (Door), N still pick tools.
- **Add drawer** (`renderDrawer`, `drawerHtml`, `wireDrawer`): Equipment (badge: how many are not
  on the plan) and Library tabs. It only redraws when its HTML changes (`_drawerHtml`), so typing
  in its search keeps focus. While a Build tool is on it shows what that tool draws next
  (`toolSettingsHtml`). Add on the rail hides or shows it (remembered, `space.engDrawer`).
- **Equipment tab** (`equipmentTabHtml`): search; To place / Everything; rooms fold to one line
  when nothing in them is left to place (`M.eqOpen`); the items of a workstation are one ⬡ row
  that opens (double-click selects the station); a table shows "🪑 n chairs", a chair the table
  and side it sits at or "⚠ loose" (`chairLinks`); while placing, a highlighted "Esc to stop" row.
- **Library tab** (`libraryHtml`, `libraryListHtml`): family chips (All, Machines, Safety,
  Amenities, Building, Furniture, `libFamOf`), one-line rows, ⓘ opens `LibraryManager.info`
  (datasheets, versions, and Edit footprint and values for standard items).
- **Heatmap pill** (`#eng-sim`): one heatmap at a time; Off clears it; the explanation box shows
  only while one is on (`setSimOut`). The floating Rules panel is gone: the same rules are the
  inspector's Checks (`engine_rules.js` › `evaluate`).
- Help text sits behind ⓘ (`tipHtml`: hover or focus shows it).
- **Theme** (`injectCss`, `syncTheme`): the editor follows the page theme and uses the app's font.
  Its colour variables `inherit` the page's (`theme.css` dark, `light.css` light), so the top bar,
  panels, accent and status colours match the rest of the app; colours that were drawn for a dark
  panel (hover, amber, orange, the workstation purple, floating boxes) are variables with a light
  value (`--eng-hover`, `--warn-ink`, `--fire-ink`, `--ws-ink`, `--float-bg`). On a dark page the plan
  is drawn dark with the main stage's `PlanRender.THEME.stage` colours (`plan_sync.js` ›
  `stageTheme`); on a light page it is the white paper. The logo uses `Brand.mark({on:"page"})`.

### Lock

```mermaid
flowchart TD
  LB["Lock (rail)"] --> Q{"something selected?"}
  Q -->|"items"| E["PlanSync.setLocked: toggle (all locked → unlock all)"]
  Q -->|"walls / corners"| F["w.fixed / n.fixed: fixed in place"]
  Q -->|"room"| RW["its walls fixed in place"]
  Q -->|"door / window only"| MSG["message: lock its wall or the layout"]
  Q -->|"nothing"| POP["popover"]
  POP --> RL["Room layout → setLayoutLock (walls, rooms, doors, windows)"]
  POP --> AE["All equipment → setAllEquipLocked"]
  POP --> SOME["n locked one by one · Unlock them"]
  RL --- LAY["also in Layers › Room layout: locked"]
```

Expected behaviour:

- `lockSel` locks what's selected; if all of it is already locked, it unlocks it. A locked item
  shows a 🔒 chip in its panel and can't be dragged; Arrange leaves it where it is.
- With nothing selected the popover (`lockPopHtml`) has the room layout and all equipment; the
  overview's Locked section has Unlock (layout) and Unlock all (items).

### Edit plan side panel (inspector)

What the inspector shows for each kind of selection, and which settings are per copy or per type.
The rules by item type are drawn in `docs/mockups/equipment-types.html`.

```mermaid
flowchart TD
  SEL{"M.sel / M.selSet"} -->|"nothing"| OV["Plan overview (overviewHtml): Checks (EngineRules.evaluate, cached by planChecks) · Rooms · Locked"]
  SEL -->|"a whole workstation (stationSel)"| STN["Station panel (stationPanelHtml): ⬡ Workstation · name · items · seats, Duplicate station · Turn 90° · ⋯ (Save to My / standard library, Ungroup, Delete) → Items in this station (pick one) → Station: name, copies stay in step | make this one different"]
  SEL -->|"several"| MULTI["n selected · Turn 90° together → Arrange (align, space evenly) → Workstation → Walls & windows type"]
  SEL -->|"wall"| WALL["header (length · part of rooms) → Type (with STC) + STC · thickness → Shape (length, direction, locks, Fix in place)"]
  SEL -->|"door / window"| OPEN["header → Door (style, width, flip) → Leads to | Window (glazing, width, STC)"]
  SEL -->|"room"| ROOM["header (max people, listed / placed) → Room → Equipment list → Walls & openings → Select its walls & doors"]
  SEL -->|"item"| HD["header: ⬡ station › one item (if in one), name, family · kind · source, chips (tag, 🔒, 🪑 at table, room, 🔥, 🧯), Turn 90° · Builder · ⋯"]
  HD --> TABS{"tabs (M.itemTab; a newly selected item opens on Here)"}
  TABS -->|"Here"| NOW["Now: In active use · Running · In use now (a table lists its Chairs)"]
  NOW --> WS["Inside ⬡ station (if in one): what an edit does, All copies | Only this station, Back to the station, Take it out"]
  WS --> COPY["This copy: position, turn (Shift = 90°), size, seat (Select the table →), level, sits on"]
  TABS -->|"Every copy n"| TYPE["the type: All n copies | Only this one; zones, placement, fire classes, hazards, floor & access"]
  TYPE --> VALS["Values: noise, risk, fire, fumes, chemical, use, reach, PPE, docs"]
  TABS -->|"Record"| LIST["tag, list room, source, version, save to a library"]
  HD -->|"⋯"| MORE["Take off the plan · Delete from the project · Select the whole station · Library info"]
  TYPE -->|"All (default)"| ALL["change goes to itemsOfType(d)"]
  TYPE -->|"Only this one"| FORK["forkItemType(d) → change goes to d only; scope back to All"]
```

Expected behaviour:

- Nothing selected: **Checks** list every rule (fails and warnings open), a finding with an item
  selects it, a rule's limit is editable (`EngineRules.setParam`), and "Full code checks report…"
  opens Code checks. **Rooms** lists area, max occupancy and placed / listed; a row selects the
  room. **Locked** appears when something is locked or fixed.
- A workstation is selected as a group: the first click on any of its items selects the whole
  station and shows the station panel; a double-click (or picking an item in its list) goes into
  the station and shows that item's panel, with a ⬡ breadcrumb back; Esc goes back up
  (`engine.js` › `selectStation`, `stationSel`, `M.wsSel`, `M.wsIn`, `onDown`, `stationPanelHtml`, `wsItemHtml`).
- Every item panel has a header and then three tabs (`engine.js` › `itemPanelHtml`, `showItemTab`):
  **Here** (Now, Inside the station, This copy: what you change most, and only on this copy),
  **Every copy** (the type's settings and its Values: they change every copy; the count is on the
  tab) and **Record** (tag, list room, library). A newly selected item opens on Here; a redraw of the
  same item keeps its tab (`M.itemTab`, `M._tabFor`). ⋯ › Save to library… opens Record. With
  only one tab's worth of content (plan structures) there is no tab bar. There is no footer: Delete
  is on the rail, and Take off the plan / Delete from the project are in ⋯.
- Sections and rows depend on the family (`itemFamily`): machines get the active-use switch, work
  zones and Values; safety items get Values (reach); furniture gets Type, Usable zone and Stored on
  it; a chair gets Seat and a shelf or cabinet gets Level in This copy.
- Rare type options (accessible approach, should be visible, Walkable, and for safety items Sits on a
  table) sit under "More options" unless they are on or the subtype needs them (a kiosk's approach, a
  display's view) (`_optRows`). Machines and building services never show Walkable.
- Machines and building services: **Fire classes it can start** (A–K toggles, `fireClasses`) with the
  extinguisher types that put them out; machines also **Hot work** and **Arc flash** pills
  (`hotWork`, `arcFlash`). Extinguishers: **Rated for** (`extClasses`). Hoods and extractors: a
  **Running** switch in Now (per copy, `zone.ventOff`). All type settings follow the All / Only this
  one scope (`wireProps` › `classSeg`, `tHot`, `tArc`, `vRun`).
- **Chairs and tables:** a chair's chip says which table and side it sits at (or "⚠ loose"); its
  Seat section has Select the table →; selecting it draws a link line to the table edge
  (`wsOverlaySvg`, `chairLinkSvg`). A table's Now box lists its chairs. Layers › Chair seats draws
  every link and rings loose chairs in amber (`seatLinksSvg`).
- **Arrange** (several items, `arrangeSel`): align left / centre / right / top / middle / bottom by
  their turned outlines, space evenly across or down (3 or more; equal gaps), turn 90° together
  around the group's middle. Locked items stay put but still set the edges. One undo step each.
- The old "holds items" flag (`def.surface`) is gone: an item that had it becomes a table when the
  project loads (`state.js` › `migrateItemDef`, from `Boe.reconcile`).
- Per copy: position, turn, size, active use, seat (pair / tuck), level, tag, list room. Resizing a
  copy that has siblings makes it its own type.
- Per type: everything on the Every copy tab. With more than one copy the scope switch shows
  "All n copies" (default) and "Only this one"; the default resets when the selection changes
  (`M.typeScope`, `_renderProps`). All: the change is applied to every def of the type and
  workstation copies are re-synced (`wireProps` › `typeDefs`, `furnSet`, `typeSet`, `wsSync`). Only
  this one: `forkItemType` runs first, then the change applies to this copy only.
- Values are read-only and come from the library or the Element Builder ("Builder").
- Rooms: Delete on the rail removes the room area only; "Select its walls & doors" selects the room
  with its own walls (not shared ones) and their openings, so Delete removes them together.

## Equipment list and library

```mermaid
flowchart TD
  ADD["Add: library drag, ＋, name box, Import list"] --> DEF["def with boeRoom, alts, zone included:false, tag"]
  DEF --> ST{"Boe.status"}
  ST -->|"included, in its linked room"| PL["placed"]
  ST -->|"in another linked room"| WR["wrong: notice in Issues"]
  ST -->|"not on plan, room linked"| TP["toplace"]
  ST -->|"not on plan, room not linked"| NR["noroom"]
  ST -->|"no list room"| LO["loose"]
  EV["evaluate()"] --> REC["Boe.reconcile: join room, tags, drop stale links"]
  AP["Place automatically"] --> PP["planPlacement: big first, 3 ft aisle, 1 ft from walls, chairs at tables"]
```

Expected behaviour:

- The list is a view over the store: nothing is copied (`boe.js` header). Items exclude structure,
  engine pieces and `cat` corridor / open / exit (`boe.js` › `isItemDef`).
- Every item gets a permanent tag `<room prefix>-NN` that does not change when it moves
  (`boe.js` › `ensureTag`, `_nextTag`).
- `reconcile` runs at the start of every `evaluate()`: an unlisted placed item joins the list room
  linked to its drawn room; deleted plan rooms unlink their list rooms (`boe.js` › `reconcile`).
- A list room and a drawn room linked together share one name (`boe.js` › `linkRoom`,
  `renameRoom`, `onPlanRoomRenamed`).
- Moving an item to another list room takes it off the plan if it stands elsewhere; a table's riders
  follow it (`boe.js` › `moveToRoom`).
- `putOn` places an item in a slot along a placed table, or lists it on an unplaced one, and marks
  non-surface, non-chair items `benchtop` (`boe.js` › `putOn`, `_slotOn`).
- Equipment-list notices are shown in Issues but do not change the score (`boe.js` › `notices`,
  `scoring.js` › `_scoreAndGate`).

### Import list

```mermaid
flowchart LR
  P["paste / open file"] --> PL["Boe.parseList"]
  PL --> MI["Boe.matchIndex (all libraries)"]
  PL -->|"Library ID column"| EX["exact: that item (130)"]
  EX --> LIB
  MI --> MC["Boe.matchCandidates: top 6 per line"]
  MC --> PICK{"best score ≥ 50?"}
  PICK -->|"yes"| LIB["library item (Match / Likely / Check)"]
  PICK -->|"no"| NEW["New: size, kind, datasheet"]
  LIB --> ADD["add(): undoPoint, Boe.importRows"]
  NEW --> ADD
  ADD --> SAVE["optional: My library / addToStandard"]
```

Expected behaviour:

- `parseList` reads a CSV / TSV when the first line has a separator (quantity from the item text when
  there is no Qty column; optional `Library ID` and `Notes` columns), else lines: a title line is
  skipped, `Room:` or `# Room` sets the room for following lines, and so does a paragraph's first
  line (first line, or after a blank line) with no quantity that is a known room name or contains
  room / hub / shop / lab / studio / bay / wing / floor / annex / garage; bullets and checkboxes
  are stripped, quantities like `2x drill`, `Prusa MK4 x3`, `Band saw (2)`, `Sink 1x` are read
  (`boe.js` › `parseList`, `_qtyOf`, `parseCsv`).
- A row's Library ID equal to an item's id is an exact match (score 130), above make + model
  (`boe.js` › `matchCandidates`).
- Matching weights words by rarity, handles plurals, joined words and one-letter typos; an exact
  make + model scores highest; a line naming another maker is at most "check" (`boe.js` ›
  `matchCandidates`).
- Below `MATCH_MIN` (50) a line becomes a new custom item (default 3 × 2 ft)
  (`boe.js` › `MATCH_MIN`, `addCustom`).
- `importRows` creates missing rooms by name, adds `qty` copies, gives the copies of one new item a
  shared `typeId`, and records the list's make / model on items without one (`boe.js` ›
  `importRows`).
- The whole import is one Undo; an item added to a library stays there
  (`import_list.js` › `add`).

### Maintaining the standard library (end to end)

```mermaid
flowchart TD
  subgraph APP["In the app (dev server)"]
    E1["Edit plan → Library → Edit: Element Builder on a temp copy (editAsset)"]
    E2["Placed item panel: Save to standard library (saveStandardAsset)"]
    E3["Custom item panel: Add to the standard library + category (addToStandard)"]
    E4["Import list: new line → Add to standard (addToStandard, note 'Added from an equipment list')"]
    E5["#/library → item Info: add a datasheet link (saveStandardAsset, note '… link added')"]
    E6["Workstation panel: Add to standard library (saveKitToStandard)"]
  end
  HAND["Hand edit / new file in standard-library/assets/category/"] --> IDX["npm run assets:index: bumpEdited (rev + 1, --note), checkAsset / checkKit, save versions/id/rev.json, write index.json"]
  E1 & E2 & E3 & E4 & E5 & E6 --> SAVE["rev = library rev + 1, history note → _writeStandard"]
  SAVE -->|"dev server"| POST["POST /__library/asset: quick checks, kind clash, 409 stale rev, write, rebuild index, roll back if skipped"]
  SAVE -->|"no dev server"| DL["download id.json → put it in its folder → assets:index"]
  DL --> IDX
  POST --> FILES["standard-library/assets/*.json + index.json (versions: rev, hash)"]
  IDX --> FILES
  FILES --> TEST["npm test: assets:index --check (stale index or bad file fails)"]
  TEST --> PR["git diff → pull request → review (one item per request)"]
  PR --> LOAD["other users: loadStarter fetches index.json + files"]
  LOAD --> UPDN["projects keep their pinned version → updates() → Review changes (Update / Keep)"]
```

Expected behaviour:

- Every way of changing the standard library ends in a file under `standard-library/assets/` with a higher
  `rev` and a history note; nothing else holds standard values (`asset_library.js` ›
  `saveStandardAsset`, `saveKitToStandard`; `build_asset_index.mjs` › `bumpEdited`).
- The dev server is the only writer, only from its own page, only inside `standard-library/assets/` (or
  `SPACE_ASSET_WRITE_DIR`), and only files the index builder accepts (`serve.py`).
- `index.json` is always regenerated, never hand-edited; `npm test` fails when it is stale
  (`package.json` › `test`).
- Review and history beyond `history` notes are git's: the app does not merge concurrent edits; a
  stale save gets 409 and the user reloads.
- Projects never change when the library does; they see a newer version and choose
  (see Library versions).

### Contributing from other spaces

The true standard library is the GitHub repo. Only the owner approves and merges. Outside spaces
contribute by downloading the item files from the app and uploading them into the library folder
on GitHub (Add file → Upload files), which opens a pull request from their fork.
Decisions (2026-12-26/27): no issue form, upload into the folder; old versions are kept as copies
in the repo (built: stage 1); library data is CC BY 4.0; the owner is the only approver for now.
Built: stage 1 (saved versions), stage 2 (version picker), stage 3 (the Contribute page, below
inside "Contributor's app"), stage 4 (the pull request check and the publish step on merge:
`.github/workflows/library-check.yml`, `library-publish.yml`; they run once pushed to GitHub).

```mermaid
flowchart TD
  subgraph APP["Contributor's app: #/contribute (contribute.js)"]
    F["candidates(): items made here (one per type), My library items and workstations, standard items changed here (changedFromLibrary)"] --> CB["Show filter (new / changed), tick items; category for new ones; source link"]
    CB --> CHK["fileOf(row): validate, category set, edit based on the current version (else 'update it first'), kit members all standard"]
    CHK --> WHO["name / space (optional) → pull request text with the CC BY 4.0 line"]
    WHO --> DL["Download one .zip (zip(): stored) with category/id.json per item; an edit keeps the rev it was based on"]
  end
  DL --> UP["GitHub: standard-library/assets → Add file → Upload files (fork + pull request)"]
  UP --> CI["library-check.yml (pull_request_target; checker from the base branch, PR read as data): library_pr_check.mjs runCheck: checkAsset / checkKit, no PDFs, id not used elsewhere, rev = current version, history untouched, versions/ / index.json / categories.json untouched, CC BY 4.0 in the PR text"]
  CI -->|"fails"| FIX["comment (summary): the problems per file → contributor uploads fixed files to the same PR"]
  FIX --> CI
  CI -->|"passes"| SUM["comment (summary): field-by-field changes per item, version n → n + 1"]
  SUM --> REV{"owner review"}
  REV -->|"decline"| CL["close with a reason"]
  REV -->|"needs changes"| FIX
  REV -->|"merge"| PUB["library-publish.yml: build_asset_index.mjs --by author --approved-by merger --space (from the PR text) --pr --since (base index): bumpEdited rev + 1 with the stamp; stampNew: new items 'Added', unattributed new entries credited"]
  PUB --> SNAP["writeSnapshots: versions/id/rev.json (never changed afterwards)"]
  SNAP --> IDX["rebuild index.json (every version listed); --check; commit to the default branch as github-actions[bot]"]
  IDX --> USE["every app: item page lists versions with publisher / approver; a project pins any version, newer or older"]
```

Expected behaviour (app side, built):

- The list holds: items made in the project (one row per type, `itemTypeKey`), My library items
  (an edit when the id is a standard item's, else new), My library workstations not yet in the
  standard library (blocked if a member is not a standard item), and standard items whose values
  differ from the library, compared as element values (`asset_library.js` › `changedFromLibrary`).
  A generic item given this space's make and model (an equipment list does that) is not listed for
  that alone, and its file carries no brand (`contribute.js` › `candidates`, `fileOf`).
- A changed item placed from an older version than the library's is blocked until it is updated,
  so a contribution never undoes later changes.
- An edit's file keeps the standard item's name, id, category, `rev` and history; a new item's
  file has `rev: 1`, no history and the chosen category. A source link is added to `sources`.
- The .zip holds only the item files, in their category folders; nothing else about the project.
- The upload link is `https://github.com/<repository>/upload/<branch>/<path>` from
  `categories.json` › `repository`, copied into `index.json` (`contribute.js` › `uploadUrl`).

Expected behaviour (GitHub side, built):

- The check runs on `pull_request_target` so it can comment on pull requests from forks; the
  checker comes from the base branch and the pull request's files are read with `git show`, so
  nothing from the pull request runs (`library-check.yml`).
- A contribution (a pull request from a fork) may only add or change `<category>/<id>.json` files.
  An edit must keep the library's current `rev` and its `history` (a lower rev: "made from version
  n, update it first"; a higher one: "leave rev at n"); a new item uses an id the library doesn't
  have, with `rev` 1 or none and no history. `versions/`, `index.json`, `categories.json`, removals
  and files elsewhere are refused; the text must agree to CC BY 4.0 (the app's line, or a ticked
  box in `.github/pull_request_template.md`) (`tools/library_pr_check.mjs` › `runCheck`, `agreed`).
- The maintainer's own pull requests skip those contribution rules, still pass the item rules,
  and must leave the whole library building (`assets:index --check` on the pull request's files).
- The comment is one comment, edited on each run: the problems per file, then each item's
  field-by-field changes and the version it becomes (`summary`, `diff`).
- Only the publish step on merge sets the new `rev` and the history entry's `by` (the pull request
  author, with the space named in the app's text) and `approvedBy` (who merged), so nobody can claim
  another author; it saves the copy, rebuilds the index and commits (`library-publish.yml`;
  `build_asset_index.mjs` › `bumpEdited`, `stampNew`). Publishing twice changes nothing.
- The maintainer's own new versions (saved with the dev server, no `by`) are credited on merge too,
  keeping their number and note.
- Copies under `versions/` are never edited (`assets:index` and `npm test` refuse a changed old copy).
- The dev server's direct save stays for local work; the published library changes only by merge.
- Tested locally in a temporary git repo (`tests/run_library_ci_tests.mjs`), and the app's own
  download is run through the check in the smoke test (scenario AD).

### Library versions

```mermaid
flowchart TD
  PLACE["addToProject(asset)"] --> CP["assetToDef: copy values, library.rev"]
  CP --> PIN["pinAsset: state.assetPins[lib/id@rev]"]
  LOAD["loadStarter: index.json + asset files"] --> UPD["updates(): compare pin vs library"]
  UPD --> S{"state"}
  S -->|"newer"| BAN["banner: Review changes"]
  S -->|"older / unrecorded / gone"| REST["listed under 'more'"]
  BAN --> REV["reviewUpdates dialog"]
  REV -->|"Update"| AU["applyUpdate: take untouched fields + ticked ones"]
  REV -->|"Keep version n"| KV["keepVersion: skipRev"]
  INFO["item dialog (LibraryManager.info): saved versions, what each changed, who published"] -->|"Use this version"| VR["versionRows(id, rev, defs): fetchVersion copy, _diffRow per current version"]
  VR --> PICK["pickVersion dialog: same review as an update (state 'pick')"]
  PICK -->|"Use version n"| UV["useVersion: applyUpdate; older than the library → skipRev = library rev"]
```

Expected behaviour:

- Every published version of a standard item is kept as a copy in
  `standard-library/assets/versions/<id>/<rev>.json`: the item without its history, plus `published` (that
  version's history entry). The copy of the current version follows the item; a copy of an older
  version never changes, since `index.json` records each copy's fingerprint and `assets:index` /
  `--check` refuse a changed one (`build_asset_index.mjs` › `snapshotOf`, `writeSnapshots`,
  `readAssetFolder`). `index.json` › `versions[id]` = `{ rev, hash, copies:{rev: fingerprint} }`, or
  `{ removed:true, copies }` for an item whose file was deleted.
- A history entry may carry `by` and `approvedBy` (`{ github, name?, space? }`): who published and
  who approved that version; the item dialog shows them, and marks versions with no saved copy
  (`library_manager.js` › `whoHtml`; `asset_library.js` › `savedVersions`, `hasCopy`,
  `fetchVersion`).
- A project never takes new library values by itself; only `applyUpdate` changes them, when the
  user asks (`asset_library.js` versions header).
- The version picker moves a project's copies of a standard item to any saved version, older or
  newer: the item dialog lists each version with what it changed from the one before, who
  published it, and which ones this project uses; "Use this version" loads the copy and shows the
  same review as an update (values changed in the project are kept unless ticked). It moves every
  copy in the project, or only the one the dialog was opened from when that box is ticked. Going
  back to an older version sets `skipRev` to the library's version, so no "newer version" notice
  until a later one appears (`library_manager.js` › `pickVersion`; `asset_library.js` ›
  `versionRows`, `_diffRow`, `useVersion`). Saving to the library from the dev server records the
  new copy so it can be picked without a reload (`_savedCopy`).
- `applyUpdate` changes a field when the project's value still equals the pinned version, or the
  field is ticked ("Replace yours"); it renames labels that started with the old name, sets
  `library.rev` and re-pins (`asset_library.js` › `applyUpdate`).
- A size update keeps each copy's centre, in every alternative (`asset_library.js` › `_resizeDef`).
- Items placed before versions existed get a version recorded only when they equal the library
  item (`asset_library.js` › `recordVersions`); library zones fill in only for items with no zones
  and no recorded version (`asset_library.js` › `fillMissingZones`).
- The banner counts only "newer" rows not kept (`library_manager.js` › `pending`); Undo of an update
  also restores other alternatives' positions (`library_manager.js` › `undoable`).

### Saving to the standard library

```mermaid
sequenceDiagram
  participant UI as Library / Import list
  participant AL as asset_library.js
  participant S as serve.py
  participant IX as build_asset_index.mjs
  UI->>AL: saveStandardAsset(asset)
  AL->>AL: unchanged content? return unchanged
  AL->>AL: rev = previous + 1, history += note
  AL->>S: GET /__library/status
  alt not writable
    AL->>UI: download {id}.json
  else writable
    AL->>S: POST /__library/asset (X-Space-Library: 1)
    S->>S: same origin (403), size (413), check_asset (400)
    S->>S: same id is another kind (item vs kit)? 400
    S->>S: rev ≤ rev on disk? 409
    S->>S: back up, write category/id.json, remove same id elsewhere
    S->>IX: node build_asset_index.mjs --dir
    alt the builder skipped this file
      S->>S: restore the backup, rebuild the index
      S->>AL: 400 { error: the builder's reason }
    else
      S->>AL: 200 { path, index }
    end
  end
```

Expected behaviour:

- A save must be a later `rev` than the file on disk, so two editors cannot overwrite each other;
  the 409 message tells the user to reload (`app/serve.py` › `do_POST`).
- The server runs quick checks first (`serve.py` › `check_asset`, `check_kit`: kind, id,
  category, label, class, furniture subtype, rev, size, PPE keys). The index builder is the full
  rule set (`tools/build_asset_index.mjs` › `checkAsset`, `checkKit`: id matching the file name,
  category matching its folder and `categories.json`, ratings 0–4, risk 0–5, usage 0–1, URLs,
  footprint shapes, kit members in the library); a save it skips is rolled back and refused with its
  reason, so the library on disk never holds a file the index leaves out (`serve.py` › `do_POST`).
- An id belongs to one kind: a kit cannot replace an item of the same id, or the reverse
  (`serve.py` › `do_POST`).
- The `workstations` category is for kits only; it is not offered for items
  (`asset_library.js` › `loadStarter`, `build_asset_index.mjs` › `checkAsset`).
- `build_asset_index.mjs` (no `--check`) first bumps hand-edited files whose content hash changed
  under the same `rev` (`bumpEdited`), then writes `index.json` with `files` and `versions`
  `{rev, hash}`; `--check` fails when `index.json` is stale or a file is invalid.
- Without the dev server, saving downloads the file with its new `rev` (`asset_library.js` ›
  `_writeStandard`).
- `addToStandard` links the project items to the new library item and drops their own `typeId`
  (`asset_library.js` › `addToStandard`).

## Simulation pipeline

### Obstacles

```mermaid
flowchart TD
  DEFS["allZoneDefs, zone.included"] --> BLK{"_adaIsBlocking / _egressIsBlocking"}
  BLK -->|"walkable, floor, door, exit, blocksMovement:false"| FREE["free floor"]
  BLK -->|"walls, machines, furniture, safety items"| FP["simBlockerFootprint: rotated rect, polygon walls"]
  FP --> LVL{"shelf above? chair?"}
  LVL -->|"above: no floor; chair: tucked / seat / loose"| OPQ{"workZoneOn(def, z)?"}
  OPQ -->|"yes"| OPZ["add operator zones"]
  OPQ -->|"no"| GRID["stamp grid cells"]
  OPZ --> GRID
  GRID --> CARVE["simCarveEngineDoors: free door cells"]
  CARVE --> FEN["simStampFenced: fenced activity zones block"]
  FEN --> RUN["sim-specific pass"]
```

Expected behaviour:

- Footprints respect rotation; drawn structural polygons block by their outline, with an edge
  tolerance of ~0.71 cell so thin diagonal walls form an unbroken barrier
  (`state.js` › `simBlockerFootprint`).
- Walkable items (mats, floor tape, bare areas) never block (`state.js` › `isWalkableDef`;
  `sim_ada.js` › `_adaIsBlocking`; `sim_egress.js` › `_egressIsBlocking`).
- Engine doors are real gaps: after walls are stamped, their cells are freed; exit cells stay exits
  (`state.js` › `simCarveEngineDoors`).
- Fenced activity zones block walking, ADA and egress whether or not they are in use; unfenced
  ones never block egress (`state.js` › `simFencedZones`, `simStampFenced`).
- Overlap pairs that are allowed: a benchtop item on a surface, a chair with a table / bench,
  anything on a walkable item, an item with level "above" with anything that isn't above, and an
  item with level "under" with a surface (`state.js` › `simOnSurfacePair`, `itemLevel`,
  `simSurfaceUnder`). Overlap counts and optimizer collisions skip these pairs.
- An item with level "above" takes no floor in any grid; a chair's footprint is decided by
  `chairSimState` (see [Chairs in the simulations](#chairs-in-the-simulations))
  (`state.js` › `simBlockerFootprint`).
- Grids are capped by `SIM_CELL_BUDGET` (`SIM_OPT_CELL_BUDGET` in optimizers) and the user's
  resolution is restored afterwards (`state.js` › `simWithCappedRes`, `simCapRes`).
- Heatmaps paint only inside the analysis rooms when rooms are drawn (`state.js` › `simScopeMask`,
  `getAnalysisRooms`).
- ADA, egress and noise grid sizes are in feet; on a metre-calibrated image plan the stage units
  are metres (to verify that all limits are converted).

### Active use and worst case

```mermaid
flowchart LR
  M["state.workZoneMode"] -->|"worst"| ALL["every machine's operator zones count"]
  M -->|"active (default)"| ACT["only zones with z.activeUse"]
  ALL --> USE["ADA + egress obstacles, work-zone checks, activity zones in use"]
  ACT --> USE
  FUR["furniture / structural"] -->|"workZoneOn false"| NOOP["no operator zone in ADA / egress"]
```

Expected behaviour:

- `workZoneOn(def, z)` is true for machines when the mode is "worst" or the item is marked Active
  use; never for structure or furniture (`state.js` › `workZoneOn`).
- Activity zones are "in use" by the same rule (`state.js` › `activityZoneOn`).
- Maintenance zones and furniture usable zones always count in the work-zone checks
  (`sim_workzones.js` › `build`: `it.on`).
- Noise ignores active use (`sim_noise.js` › `_noiseGetSources`).
- The mode is saved in the snapshot and in project files ("worst" only) (`state.js`,
  `controls.js` › `_exportProjectNow`, `applyProject`).

### ADA

```mermaid
flowchart LR
  A["runAdaCheck (needs scale)"] --> G["_adaBuildGrid, 0.5 ft cells"]
  G --> DT["_adaDistanceTransform: BFS from obstacles and stage edge"]
  DT --> C["_adaCorridorStats: fail < 36 in, marginal < 44 in"]
  G --> D["_adaCheckDoorWidths: clearWidthFt, 32 in / 36 in exits"]
  C --> P["paint red / amber / green in scope"]
  D --> R["_simResultCache.ada"]
  C --> R
```

Expected behaviour:

- A free cell fails when its distance to the nearest obstacle is under half of 36 in, is marginal
  under half of 44 in (`sim_ada.js` › `_adaCorridorStats`).
- Engine doors use `clearWidthFt`, not their wall-thick box; exit doors need 36 in, others 32 in
  (`sim_ada.js` › `_adaCheckDoorWidths`).
- The stage edge counts as an obstacle (`sim_ada.js` › `_adaDistanceTransform`).

### Egress

```mermaid
flowchart LR
  E["runEgressCheck"] --> G["_egressBuildGrid: 0 free, 1 blocked, 2 exit"]
  G --> W["_egressBFS → simWalkDistance from exit cells"]
  G --> CAP["_egressExitCapacity: 0.2 in per person"]
  OL["_egressOccupantLoad → totalOccupantLoad: rooms by use"] --> RES["result"]
  W --> MT["max travel vs 200 ft, dead end vs 20 ft"]
  MT --> RES
  CAP --> RES
```

Expected behaviour:

- Exit cells are seeds and are never overwritten by obstacles (`sim_egress.js` › `_egressBuildGrid`).
- Walking distance is 8-neighbour Dijkstra; diagonals may not cut a blocked corner
  (`sim_egress.js` › `simWalkDistance`).
- Unreachable free cells are -1 and paint purple (`sim_egress.js` › `_egressBFS`,
  `_egressPaintCanvas`).
- The heatmap, the code checks and the optimizer's egress objective share one occupant load:
  each drawn room in scope by its use, else the floor (analysis scope, converted to ft²) at the
  project's use (`sim_egress.js` › `_egressOccupantLoad` → `state.js` › `totalOccupantLoad`; see
  Occupancy below).

### Noise

```mermaid
flowchart LR
  N["runNoiseCheck"] --> S["_noiseGetSources: dba_active or noiseDb > 40, prob = schedule_prob or 0.5"]
  N --> STC["_noiseBuildStcGrid: walls / doors STC per cell"]
  S --> PRE["_noisePrecompute: L = Lsrc − 20 log(d / 1 m) − 0.5 × ΣSTC"]
  STC --> PRE
  PRE --> SUM["Σ prob × 10^(L/10) + ambient 40 dBA"]
  SUM --> OUT["max, mean, cells ≥ 85, ≥ 90 dBA"]
```

Expected behaviour:

- The map is the deterministic expected energy, not a Monte Carlo run (`sim_noise.js` ›
  `_runNoiseCheck`); the file header still says Monte Carlo.
- Distances below 1 m are clamped to 1 m (`sim_noise.js` › `_noiseRefDist`, `_noisePrecompute`).
- Wall STC comes from the def (`stc`, else `stcOverride`, else 35); construction lines and floors do
  not attenuate (`sim_noise.js` › `_noiseBuildStcGrid`; kinds in `plan_render.js` › `WALL_KINDS`).
- STC cells are stamped from each piece's bounding box and summed per cell crossed, so a thick or
  diagonal wall may count more than once (to verify).

### Traffic

```mermaid
flowchart LR
  DS["trafficAddDataset(rows)"] --> B["trafficBuild: match tool by id, name, short"]
  B --> F["trafficFrames: 5 / 15 / 30 / 60 min steps"]
  F --> ST["trafficStats: peak people, person-hours"]
  ST --> LV["trafficLevelFor: peak ÷ stations"]
  LV --> SM["trafficScoreMode: heavy → peak, light → summer"]
  SM --> CG["Room to work & traffic bar"]
  F --> TL["time-lapse: People, Noise, Total use"]
```

Expected behaviour:

- Sessions for tools not on the plan are counted as "off plan" and left out; an open session runs
  to the end of the log (at least 1 h) (`sim_traffic.js` › `trafficBuild`).
- Level: under 30 % of stations busy at the peak is light, 70 % or more is heavy
  (`sim_traffic.js` › `trafficLevelFor`). "Stations" are every placed non-structural, non-amenity
  item, furniture included (`sim_traffic.js` › `_trafficStations`) (to verify whether furniture
  should count).
- Only the dataset chosen as Expected traffic affects the score (`state.js` › `trafficScoreMode`).

### Work zones

```mermaid
flowchart TD
  B["build(): walls, items with op / mt / kb / usable / activity / approach / view shapes"] --> R["run()"]
  R --> C1["1 operators have room: FAIL"]
  R --> C2["2 shared operator space: FAIL risk ≥ 3, else CHECK"]
  R --> C3["3 kickback / material paths clear of people: CHECK"]
  R --> C4["4 maintenance clear: CHECK"]
  R --> C5["5 tables accessible ≥ 80 %: CHECK"]
  R --> C6["6 activity zones clear: FAIL / wall CHECK"]
  R --> C7["7 no through traffic: CHECK"]
  R --> C8["8 nothing through a wall: FAIL"]
  R --> C9["9 kiosks accessible: FAIL"]
  R --> C10["10 displays in view: info"]
  C1 --> FS["forScore: rows + flags, cached by layout"]
```

Expected behaviour:

- Overlaps are sampled on a 3-in grid and ignored under 1 ft² (`sim_workzones.js` › `overlap`,
  `STEP_FT`, `MIN_FT2`).
- Walkable items are never in the way; chairs do not count against operator zones or usable zones;
  a benchtop item and its table are "related" and never conflict (`sim_workzones.js` › `run`,
  `related`).
- Kickback and material cones are 30 ft and stop at walls (`sim_workzones.js` › `build`: `cone`).
- Check 7 compares exit-to-item walks with and without unfenced in-use activity zones (detour over
  15 ft and 1.5×) on the code-check grid (`sim_workzones.js` › `throughTraffic`).
- A FAIL row fails the layout; the bar is left out when nothing has work zones
  (`scoring.js` › `computeMetrics`, `_scoreAndGate`). Details: [Work zones](WORK_ZONES.md).

### Safety rules

One module, `safety_rules.js` (`window.SafetyRules`), holds the safety predicates and limits. Every
check reads it, so Code checks, the Edit plan Checks and the heatmaps can't disagree.

```mermaid
flowchart LR
  DEF["item def: elementClass, subtype, fireClasses, extClasses, hotWork, arcFlash, building"] --> SR["SafetyRules"]
  Z["zone: ventOff (per copy)"] --> SR
  SR --> FAM["family: machine · safety · amenity · building · furniture"]
  SR --> FC["fireClassesOf × extClassesOf, travelFt (A 75 · B 50 · C on A/B · D 75 · K 30)"]
  SR --> HZ["isHotWork · isArcFlash · isCapture + isRunning · isEyewash · isChem"]
  FC --> CC["sim_checks: extA, extCls, extN, flamcab"]
  FC --> ER["engine_rules: fire (straight line)"]
  FC --> FH["sim_fire: extinguisher reach"]
  HZ --> CC2["sim_checks: hotwork, eye, capture"]
  HZ --> WZ["sim_workzones: arc light"]
  HZ --> FU["sim_fumes: running hoods"]
  FAM --> UI["Edit plan inspector, Add drawer (Library family chips), Element Builder picker, Layout list"]
```

Expected behaviour:

- **Families** (`family`): furniture by class; amenity-class items by subtype — safety (eyewash,
  shower, first aid, fire extinguisher, sand, fume hood, fume extractor, AED, spill kit,
  flammables cabinet), amenity (sign-in kiosk, TV / display, sink, trash), building (floor drain);
  a tool with `building: true` (air compressor) is a building service, fixed in place. A building
  service still counts as a machine for noise and fire (`isTool`).
- **Fire classes** (`fireClassesOf`): the item's `fireClasses` list; without one, estimated: A when
  the fire rating is above 0, B for wash / solvent / spray / fuel names, C unless the power says
  none / manual; furniture by what's stored (combustible stock A; flammable liquids A, B); a
  flammables cabinet B.
- **Extinguishers** (`extClassesOf`): `extClasses`, else from the name (CO₂ / clean agent B C,
  Class D D, wet chemical A K, water mist A C, foam A B, water A, otherwise ABC); sand is D.
- **Distances** (`travelFt`, NFPA 10-2022): A 75 ft, B 50 ft (20-B or larger), D 75 ft, K 30 ft;
  C uses the smallest of the item's A / B distances, else 75 ft. An extinguisher's reach on the fire
  heatmap is its longest class distance (`extReachFt`).
- **Hazards:** `hotWork` and `arcFlash` flags on the item; an item without the flag falls back to its
  name (welder, plasma, torch, grinder…). Library machines carry the flags.
- **Ventilation:** fume hood and fume extractor subtypes (or `captures: true`) capture within their
  reach (`coverage`, else 1.5 ft) while running; the Running switch in the panel sets
  `zone.ventOff` for that copy.
- `extinguisherAdvice` / `fireLabel` name the extinguisher types that put out every class of an
  item (shown in its panel and chip).

### Code checks

```mermaid
flowchart TD
  CC["computeCodeChecks"] --> G["buildGrid: 0.25 ft (1 ft fast), block / floor / door / exit"]
  G --> HT["simDistanceTransform: clear half-width"]
  HT --> WK["walk mask ≥ 14 in, route mask ≥ 18 in"]
  WK --> EG["Getting out: travel, unreachable, occupant load, exits, capacity, separation"]
  WK --> AD["Accessibility: 36-in route to tools, turning circle, doors"]
  G --> FI["Fire: Class A walk, each item's fire classes, extinguisher count, flammables cabinet, hot work"]
  WK --> EY["Eyewash: 55 ft walk"]
  NM["noiseModel + stationNoise"] --> NO["Noise: zones, shift average, stations, speech"]
  G --> FU["Fumes: capture, outdoor air, exhaust"]
```

Expected behaviour:

- The grid is in feet, converting metre stages (`sim_checks.js` › `buildGrid`: `k`).
- Doors are openings in their walls; clearance is measured to walls and machines, not to "outside"
  (`sim_checks.js` › `buildGrid`).
- Fenced activity zones block (`sim_checks.js` › `buildGrid`); work zones are not added here.
- **Fire:** a walking-distance field per fire class, seeded at the extinguishers rated for it.
  `extA` = the longest walk to a Class A unit; `extCls` = every item with fire classes has a rated
  unit for each within `travelFt`; `extN` = Class A units for the floor area; `flamcab` = a
  flammables cabinet when any machine uses Class B liquids (`sim_checks.js` › fire block,
  `SafetyRules`).
- **Capture** counts only running hoods / extractors (`zone.ventOff`).
- Noise uses the noise heatmap's own model at each tool's centre (`sim_checks.js` › `noiseModel`,
  `stationNoise`).
- Results are cached by a layout signature; the optimizer's "fast" mode uses a 1 ft grid and NIOSH
  dose only (`sim_checks.js` › `layoutSignature`, `forScore`, `window.__SCORE_FAST`).
- **Occupancy:** occupant load = Σ over drawn rooms in scope of ⌈area ÷ factor⌉, the factor from the
  room's use or the project's (default shop, 50 net ft²); max occupancy shown per room is ⌊area ÷
  factor⌋ (`state.js` › `OCC_USES`, `occupantLoad`, `maxOccupancy`, `occText`; IBC Table 1004.5;
  `state.js` › `occupancyRooms`, `totalOccupantLoad`).

### Evaluation and scoring

```mermaid
flowchart TD
  EV["evaluate()"] --> REC["Boe.reconcile"]
  REC --> BODY["_evaluateBody + PPE + generic flags"]
  BODY --> SG["_scoreAndGate"]
  SG --> CM["computeMetrics"]
  CM --> CODE["code bars: CodeChecks.forScore"]
  CM --> DES["design bars: congestion, safety"]
  CM --> WZ["work zones bar: WorkZones.forScore"]
  CODE --> AVG["weighted mean of (v − 1)/4 × 80 + 20"]
  DES --> AVG
  WZ --> AVG
  AVG --> GATE{"fail row or critical flag?"}
  GATE -->|"yes"| CAP["gate fail, score capped at 59"]
  GATE -->|"no"| GW["warn if warn rows, warnings, > 2 notices; else pass"]
```

Expected behaviour:

- Bars are 1–5. A code bar is 0.5 × mean + 0.5 × worst of its rows, with pass 5, check 3.5, fail
  1 + 2 × `frac` (`scoring.js` › `_rowScore`, `computeMetrics`).
- Bars with no data are left out of the weighted mean; weights are `METRIC_DEFS` or
  `state.metricWeights` (`data.js` › `METRIC_DEFS`, `state.js` › `metricWeight`).

### Weights by room use

```mermaid
flowchart LR
  G["Global weights: state.metricWeights or METRIC_DEFS"] --> UW["useMetricWeight(use, id): state.useWeights[use] or global"]
  PR["USE_WEIGHT_PRESETS (suggested per use)"] -->|"Start from the suggested weights"| UW
  RM["Rooms on the floor plan (occupancyRooms) × their use (roomOccUse)"] --> BL["useWeightBlend(): share of floor area per use"]
  UW --> MW["metricWeight(id) = Σ share × use weight"]
  BL --> MW
  MW --> SG["_scoreAndGate: bars, scoreMath.weightsFrom"]
  MW --> RP["Report: the bars, the blend line"]
  ED["Weights › Weights for: global or a use"] -->|"change"| RS["weightsChanged → Plans.rescoreOthers"]
```

Expected behaviour:

- A room use without weights of its own follows the global weights; with none set anywhere the
  score is exactly the global one (`state.js` › `metricWeight`, `hasUseWeights`).
- A floor plan's weight for a bar is its rooms' use weights blended by floor area (rooms in the
  analysis scope; no rooms → global) (`state.js` › `useWeightBlend`).
- The first edit of a use's weight starts its set from the global weights; "Start from the
  suggested weights" uses `USE_WEIGHT_PRESETS` (a judgement, not from a code); "use global" drops
  the set (`render.js` › `renderMetrics`, `weightScopeEl`).
- Each bar shows the weight being edited and, when it differs, the weight this floor plan uses
  ("→ n% here"); Show the math and the report name the blend (`scoring.js` › `weightsFrom`).
- A weight change reaches every floor plan: the other plans' scores are dropped and scored again
  (`plans.js` › `rescoreOthers` → `autoScore`).
- Saved in the autosave and the project file (`state.useWeights`; `controls.js` export / import).
- Room to work & traffic: floor covered by machines and furniture (chairs and walkable items
  excluded; items on a table add nothing), gaps under 36 in, expected traffic
  (`scoring.js` › `_designMetrics`).
- Layout safety counts the layout-rule issues once each, plus high-risk tools within 5 ft of
  low-risk work (`scoring.js` › `_designMetrics`).
- Code-check, work-zone and equipment-list findings join Issues; equipment notices are not scored
  (`scoring.js` › `_scoreAndGate`, `_checkFlags`).
- With several floor plans, each `evaluate()` records the shown plan's score
  (`plans.js` › `noteScore`).

### Layout report (PDF)

```mermaid
flowchart TD
  BTN["Report (PDF): score card, ··· menu, Edit plan Checks"] --> DLG["Report.openExport: floor plans and configurations, all ticked (skipped when there is one of each)"]
  DLG --> EX["Report.exportPdf({plans, configs})"]
  EX --> CF["each configuration: loadPreset"]
  CF --> PL{"several floor plans?"}
  PL -->|"yes"| SW["Plans.switchTo each picked (quiet)"]
  PL -->|"no"| G
  SW --> G
  SW --> G["gatherPlan: evaluate(), PlanSync.frame / elements"]
  G --> BASE["planCanvas: PlanRender.svg (theme colours inlined) + elements"]
  G --> SIMS["runSingleSim egress, ada, fire, noise, fumes"]
  SIMS --> GRID["_simLastGrid → heatmap under the plan"]
  SIMS --> RES["_simResultCache → heatmap results"]
  G --> DATA["copies of scoreMath, flags, codeChecks_ rows, workZones_ rows"]
  BASE --> DOC["Doc: pages of text (Helvetica, WinAnsi) and JPEG pictures"]
  GRID --> DOC
  RES --> DOC
  DATA --> DOC
  LOGO["Brand.pdf: logo as PDF lines"] --> DOC
  DOC --> PDF["bytes(): objects, xref, trailer → download"]
  PDF --> BACK["back to the floor plan and configuration shown before; restore the heatmap"]
```

Expected behaviour:

- The report has a cover (project, configuration, date, score and gate, key findings, the bars),
  then for each floor plan: the plan with its equipment, rooms, how the score was built, Issues,
  a page per heatmap (picture, legend, results, the code checks behind it with what they affect and
  their sources), work zones and the two layout bars; then the equipment list by room
  (`report.js` › `writePlan`, `writeEquipment`).
- **What goes in** (`report.js` › `openExport`): a dialog lists the floor plans and the
  configurations, every one ticked; All / None per group; it says how many floor-plan sections the
  picks make. With one floor plan and one configuration it exports at once. `exportPdf()` without
  options (tests) does every floor plan in the configuration shown. Afterwards the floor plan and
  configuration you were on are shown again (`loadPreset`, `Plans.switchTo`, `Engine.reload`).
- **Several configurations**: the cover compares them (score, gate, the first floor plans' scores,
  key findings with their configuration), then each configuration has a page with its score and
  plans at a glance, and its floor plans' pages ("Floor plan: name · configuration"). The equipment
  list comes once, for the configuration shown.
- **Some floor plans**: the cover says "n of m floor plans" and the facility score averages the
  picked ones.
- Several floor plans make it a facility report: the cover names every plan, lists their scores, the
  key findings with their plan and the bars by plan; a "The facility" page shows every plan; then
  each plan's pages; the equipment list names the plan each room is on. An empty plan gets one
  short page; the facility score is the average of the drawn plans, the gate the worst
  (`report.js` › `exportPdf`).
- The heatmap pictures use the same grids as the editor and the main page; heatmap results are
  measurements, and the verdicts come from the code checks (`report.js` › `simRows`).
- Branding ([BRANDING.md](BRANDING.md)): the logo on the cover, the mark in every footer, and the
  light palette whatever theme the app is in (`report.js` › `RGB`, `Doc.brand`; `brand.js` › `pdf`).
- No library: text is Helvetica (Arial widths measure it), characters outside WinAnsi are replaced
  ("≤" → "<="), pictures are JPEG (`report.js` › `Doc`, `clean`).

### Optimizers

```mermaid
flowchart TD
  Q["Quick arrange: optimizeLayout"] --> MV["movable: _scTools, unlocked, not on / carrying a surface"]
  X["Explore trade-offs: _runMosa"] --> MR["mosaCreateRun: same movable set"]
  MV --> SA["SA on evaluate() score − 4 × blocked operator / material zones"]
  SA --> CF{"better? confirm"}
  CF -->|"keep"| K["positions stay"]
  CF -->|"cancel / no gain"| RV["restore original"]
  MR --> SL["time slices: seeded random, capped grids, layout restored between slices"]
  SL --> EVL["sim_eval.evaluateLayout: ada, egress, noise in 0..1"]
  EVL --> AR["Pareto archive (cap 40)"]
  AR --> AP["user applies one row: zones written, evaluate, render"]
```

Expected behaviour:

- Neither optimizer moves fixed or locked items, structure, amenities or furniture, nor benchtop
  items on a surface and the surface carrying them (`scoring.js` › `_scTools`,
  `state.js` › `simSurfaceLocked`, `optimize.js` › `optimizeLayout`, `sim_mosa.js` ›
  `mosaCreateRun`).
- Hard constraints: the rotated box stays inside the analysis rooms and overlaps nothing by more
  than 0.3 %² (`optimize.js` › `footInside`, `collides`). Quick arrange skips allowed pairs
  (`simOnSurfacePair`); MOSA's `collides` does not (to verify).
- Quick arrange uses the fast code checks while searching and the full score before / after, and
  asks before keeping a result (`optimize.js`).
- MOSA objectives: ADA = share of free cells under 36 in + 2/15 per narrow door; egress = mean of
  travel ÷ 200 ft and exit-capacity shortfall; noise = share of cells ≥ 85 dBA (`sim_eval.js` ›
  `evaluateLayout`). Lower is better.
- MOSA never leaves a half-optimized layout visible between slices; it never auto-applies
  (`sim_mosa.js` header, `sim_ui.js` › `_mosaResultClick`).
- `sim_optimizer.js` is not loaded and must not be relied on.

### Chairs (summary)

- A chair's footprint in every grid comes from `state.js` › `chairSimState`; the full rules are in
  [Chairs in the simulations](#chairs-in-the-simulations).
- Chairs have no operator zone, are not optimizer-movable, and do not count as floor cover
  (`state.js` › `workZoneOn`; `scoring.js` › `_designMetrics`). Place automatically pulls chairs up
  to table edges (`boe.js` › `planPlacement`). A kiosk's approach space must be free of chairs
  (`sim_workzones.js`, check 9).

## Workstations

A workstation is a saved arrangement of ordinary items that is moved and duplicated as one, e.g.
a sticker production bench: a table, a shelf above it, a cutter and a heat press on it, and a
chair. It is not a new kind of element: every member stays a real item with its own tag,
equipment-list row, library version and simulation values (`workstations.js` header).

```mermaid
erDiagram
  WS_TYPE ||--|{ WORKSTATION : "copies share a type"
  WS_TYPE ||--|{ SLOT : "slots (the pattern)"
  WORKSTATION ||--|{ MEMBER_DEF : "def.ws = {id, slot}"
  WORKSTATION ||--|| MEMBER_DEF : "anchor"
  SLOT ||--o{ MEMBER_DEF : "same slot in each copy"
  WS_TYPE {
    string name
    string variantOf "set on a variant"
  }
  WORKSTATION {
    string id
    string type
    int n "1, 2, ... in its type"
    string anchor "main table / shelf"
  }
  SLOT {
    float dx "ft, anchor frame"
    float dy
    float drot "deg"
    float w
    float h
    string src "member last edited"
  }
```

Stored as `state.workstations[wsId]` and `state.wsTypes[type]`; autosaved, in the undo snapshot
(`plan_sync.js` › `storeSnapshot`) and in project files (`controls.js` › `_exportProjectNow`,
`_resetForProject`; members carry `def.ws`).

### Levels

Every item has a level (`state.js` › `itemLevel`): **floor** (default), **on** (a benchtop item on
a table or shelf), **above** (a shelf over a bench or on a wall) or **under** (a cabinet under a
table). Covering the three set-ups the stations use: a table with tools on it; a table with a shelf
above; a shelf alone with tools on it (the shelf is the anchor).

Expected behaviour:

- Items on different levels of one stack never count as overlapping; items on the same level do
  (`state.js` › `simOnSurfacePair`).
- "Above" takes no floor in the walking grids and the floor-cover bar, but what's stored on it still
  counts for fire (`state.js` › `simBlockerFootprint`; `scoring.js` › `_designMetrics`).
- "Under" sits inside its table's footprint, and no chair tucks on that side (`state.js` ›
  `chairPairing`).
- Level is set on shelves and cabinets in the item's panel (`engine.js` › `#eng-fLevel`).

### Editing and keeping copies in step

```mermaid
flowchart TD
  SEL["Select items (Shift / Ctrl-click or marquee)"] --> MAKE["Make a workstation: create()"]
  MAKE --> RID["what sits on their tables joins (ridersOfDef), and the chairs at them (seatChairs)"]
  RID --> ANC["anchor = biggest table / shelf / cart, not above"]
  ANC --> CAP["capture(): pattern = members relative to the anchor"]
  EDIT["Edit a member: drag, resize, turn, panel change"] --> CHG["changed(): capture this station"]
  CHG --> APPLY["apply() to every other station of the type"]
  APPLY --> MISS{"slot missing in a copy?"}
  MISS -->|"yes"| COPY["place a copy of the source member"]
  MISS -->|"no"| MOVE["move / resize it, copy its fields"]
  ONE["Only this one"] --> VAR["makeVariant(): own type, variantOf"]
  VAR --> JOIN["Make it match … again: joinType()"]
```

Expected behaviour:

- Changes apply to every copy by default: moving, resizing or turning a member, changing its
  settings (`COPY_FIELDS`: type ID, library, subtype, level, zones, stored contents, chair
  settings), adding items, taking one out, deleting one (`workstations.js` › `changed`, `apply`,
  `addTo`, `removeFrom`, `twins`; `engine.js` › `wsSync`, `wsEdited`, `deleteSel`).
- Each copy keeps its own position and direction: the pattern is relative to the anchor, so moving
  or turning a station's anchor never moves the other copies (`workstations.js` › `rel`, `abs`).
- A click selects the whole station, so a drag moves all of it; inside the station (double-click)
  dragging the anchor still drags the station and dragging any other member rearranges it
  (`engine.js` › `onDown`, `dragRiders`). Turning the anchor in its panel turns the station
  (`engine.js` › `wsEdited` → `Workstations.follow`).
- A station is its tables, what is on them and the chairs at them. Stations made before chairs
  joined take their chairs once per kind; a copy whose own chair already sits where the pattern
  wants one keeps it instead of getting a second (`workstations.js` › `adoptChairs`, `adoptAll`,
  `matchChairs`).
- Duplicate with the whole station selected copies it into a new station of the same type and
  selects the copy; an item picked inside a station is copied alone, and that copy is never in a
  station (`workstations.js` › `duplicate`; `engine.js` › `duplicateSel`;
  `plan_sync.js` › `_duplicateDef` drops `ws`).
- Deleting a whole station leaves its copies; deleting one item of it removes the same item from
  every copy (`engine.js` › `deleteSel`, `wholeWs`).
- "Only this one" makes the station a variant (its own type, `variantOf` = the old one); later
  edits stay with it until it is joined back, when it takes that type's arrangement
  (`workstations.js` › `makeVariant`, `joinType`).
- Copies on another floor plan take the pattern when that plan is shown
  (`engine.js` › `API.reload` → `Workstations.applyAll`).
- A station whose anchor is deleted picks a new anchor; an empty station and an unused type are
  removed (`workstations.js` › `tidy`).
- Undo (Ctrl+Z) restores stations together with the items (`plan_sync.js` › `storeRestore`).

### On the Equipment list

```mermaid
flowchart LR
  ROOM["List room"] --> KIND["Kind row: name, Workstation tag, ×N stations, items and seats each, ···"]
  KIND -->|"N > 1"| ST["Station rows: name 1, name 2 …, ···"]
  KIND -->|"···"| WM["wsMenu: Duplicate the station / Add another station · Group with n matching stations · Show on the plan · Rename · Save to My library · Ungroup · Delete the station"]
  ST --> ITEMS["Member rows (tables with what's on them)"]
  KIND -->|"N = 1"| ITEMS
```

Expected behaviour:

- Members are grouped under their kind and station; the asset list (CSV) still lists every item
  (`project_views.js` › `wsRows`, `roomCard`).
- The only tag on an item row is its workstation (⬡ name), and rows listed under their station
  don't repeat it; where an item comes from (standard library, My library, custom) is in the
  name's tooltip (`project_views.js` › `wsTag`, `_inWsRows`, `srcTitle`).
- A station row's ··· duplicates the whole station beside it on the plan (a member row's Duplicate
  copies that item only) (`project_views.js` › `wsMenu`, `duplicateItem`). Opening the Equipment
  page adds the chairs to older stations (`Workstations.adoptAll`).
- **Tools list scope** (Layout page sidebar; `controls.js` › `_elScopeTools`, `renderElementsList`, `_elRow`;
  `state.elScope`, saved): **This floor plan** (`allZoneDefs()`: its items plus the ones still to place;
  called "Whole project" with one floor plan), **Whole project** (`allZoneDefsAll()`, every floor plan) or
  **one room** of the equipment list (`d.boeRoom`, wherever its items stand; "Not in a room" too). A row
  on another floor plan (`Plans.planOf`) names it, hides its toggles and opens that floor plan when
  clicked; group toggles skip such rows. A room that's gone falls back to This floor plan.
- **Stations of one kind hold the same things** (`project_views.js` › `putOnTable`, `takeOutItem`,
  `itemMenu`, `wireDnd`; `workstations.js` › `addTo`, `removeFrom`; `boe.js` › `offSurface`):
  - an item put on a station's table (row ··· › Put on a table, a list row or a library item dropped
    on the table's row) joins the station, so every station of the kind gets a copy (`addTo` →
    `changed` → `apply` places the missing ones);
  - a member's ··· takes it out of every station: "keep only this one" deletes its copies in the
    others (`removeFrom(d, {dropTwins:true})`), "keep all n copies" leaves them as separate items;
    dragging a member row onto its own room does the first;
  - an item that only sits on a station's table offers "Add to ⬡ station (all n)" and "Take it off
    the table" (the first free floor spot past an end or beside it, not on another table);
  - Delete from the project on a member deletes it from every station.
  In Edit plan the same: "Take it out of all n" (link: keep the copies) and, for an item on a
  station's table that isn't in it, "Add to the station (all n)" (`engine.js` › `wsItemHtml`,
  `#eng-wsJoinItem`). A station that should differ is made its own kind with "Make this one different".
- **Grouping matching stations** (`workstations.js` › `signature`, `matching`, `groupSame`):
  stations made one at a time are separate kinds even with the same items. A station's signature
  is its main table's item type plus the other members' item types; stations of other kinds with
  the same signature are "matching". The kind row says "same items as n others (··· › Group)", and
  ··· (or the editor's station panel, `#eng-wsGroup`) groups them: each joins this kind
  (`joinType`) after its members take the slots of the same items here, so laying it out moves
  them and adds nothing; they take this station's arrangement and then stay in step.
- The status of a kind / station row is "On the plan" only when every member (and what is on its
  tables) is placed (`project_views.js` › `wsRows`).

### Workstation kits (saving and placing)

```mermaid
flowchart TD
  PANEL["Workstation panel"] -->|"Save to My library"| TK1["Workstations.toKit(ws): capture, slots → members"]
  PANEL -->|"Add / Save to standard library"| TK2["toKit(ws, standard): every member must be a standard item"]
  TK1 --> MEM["member: ref {id, library} or inline asset; dx, dy, drot, w, h; level; chair.pairSlot"]
  TK2 --> MEM
  MEM --> MY["saveKitToMyLibrary: localStorage space.myLibrary (kind space-kit), rev + 1 if changed"]
  MEM --> STD["saveKitToStandard: custom member? refuse; rev + 1, history"]
  STD --> WR["_writeStandard → POST /__library/asset → workstations/id.json (or download)"]
  MY --> LINK["linkKit: type.kit = {library, id}"]
  WR --> LINK
  LIB["Edit plan → Library → Workstations"] -->|"click, then click on plan"| PK["Workstations.placeKit(kit, pt)"]
  PK --> RES["kitMemberAsset: the library's current item (ref), else the inline copy"]
  RES --> ADD["addToProject per member, placeDef at anchor + (dx, dy)"]
  ADD --> TYPE{"a station type already has type.kit = this kit?"}
  TYPE -->|"yes"| SAME["new station of that type; apply(ws) matches the others"]
  TYPE -->|"no"| NEWT["new type named after the kit; capture(ws)"]
```

Expected behaviour:

- A kit stores the arrangement only; members referenced by id take the library item's current
  values when placed, and each placed item is pinned at that version like any library item
  (`asset_library.js` › `kitMemberAsset`, `addToProject`).
- A standard kit may reference only standard items; the save names the custom ones to add first
  (`asset_library.js` › `saveKitToStandard`; `build_asset_index.mjs` › `checkKit`;
  `serve.py` › `check_kit`).
- A member that is no longer in the library is skipped, and the placement says which
  (`engine.js` › `placeKitAt`).
- Placing the same kit again joins the existing station type, so edits keep applying to all its
  copies; saving a station whose type came from a kit makes that kit's next version
  (`workstations.js` › `placeKit`, `toKit`).
- A chair paired by hand keeps its pairing as the member slot (`chair.pairSlot`) and is re-linked
  to the new copy's item (`workstations.js` › `toKit`, `placeKit`).
- Stations already placed do not change when the kit gets a new version.
- My library's Export file carries its kits; importing a library file keeps them
  (`asset_library.js` › `exportMyLibrary`, `importLibrary`). The `#/library` page lists kits in a
  Workstations table with any missing members marked (`library_manager.js` › `kitsHtml`).

## Chairs in the simulations

A chair is its own asset (counted, tagged, on the asset list). In the simulations it stands for
where a person sits, not for fixed furniture. Principle: count space where people are, not where
furniture is parked.

```mermaid
flowchart TD
  C["Chair (def.chair: pair, tucks)"] --> P{"paired? (chairPairing)"}
  P -->|"pair = none, or no table edge within 1.5 ft"| L["Loose: its own footprint blocks, every mode"]
  P -->|"tucked under, near an edge, or paired by hand"| U{"station in use? (chairStationInUse)"}
  U -->|"worst case, or chair / table / item on it marked Active use"| S["Seat zone"]
  U -->|"idle"| T{"tucks?"}
  T -->|"yes (default)"| N["Tucked: no floor"]
  T -->|"no, or a cabinet under that side"| S
```

Expected behaviour:

- Pairing: the chair pairs with the table / shelf / cart whose nearest edge is within
  `CHAIR_PAIR_FT` (1.5 ft) of the chair's near edge, or that it is drawn tucked under; the side is
  the edge the chair is furthest beyond. `def.chair.pair` = a surface id pairs by hand, "none"
  never pairs. Shelves above are never paired (`state.js` › `chairPairing`).
- Seat zone: the chair's own width along that edge (no wider than the edge), and its depth limited
  to 1–2 ft (`SEAT_MIN_FT`, `SEAT_MAX_FT`), against the table edge, oriented with the table. It is
  where the person sits; people can still stand beside it and use the rest of the table, whose
  usable zone is checked on its own (`state.js` › `chairPairing`; `sim_workzones.js` check 5).
- A chair tucks unless `def.chair.tucks === false` or an item with level "under" is under the table
  on that side (`state.js` › `chairPairing`).
- In use: worst-case mode, or Active use on the chair, the table, or a benchtop item on the table
  (`state.js` › `chairStationInUse`). The table's panel has "In use now" when chairs are paired
  (`engine.js` › `#eng-tUse`).
- Every grid (ADA, egress, traffic / code checks) gets the chair's footprint from
  `simBlockerFootprint`, which asks `chairSimState`: tucked → nothing; seat → the seat zone;
  loose → the chair's own rectangle (`state.js` › `simBlockerFootprint`, `chairSimState`).
- A loose chair blocks walking in every mode, because it is in the way where it stands.
- The work-zone checks still treat chairs as never blocking a machine's operator zone or a table's
  usable zone, and still require a kiosk's approach space to be free of them
  (`sim_workzones.js`).
- Seats: chairs paired with a station's surfaces count as its seats (Equipment list, workstation
  panel) (`state.js` › `simSeats`; `workstations.js` › `seats`).
- Edit plan shows the seat zone of the selected chair, or of the chairs at the selected table:
  tinted when it counts now, dashed when tucked (`engine.js` › `wsOverlaySvg`); the chair's panel
  says where it sits and what it counts as now (`engine.js` › `chairPanelHtml`).
