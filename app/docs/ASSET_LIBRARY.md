# Asset libraries — format guide

> Library values are published specs or estimates and may be out of date. See the [disclaimer](DISCLAIMER.md).

An **asset library** is a set of ready-made tools and safety items with their values filled
in: footprint, risk, noise, fire and fume ratings, PPE, and coverage. Setting up a new
space becomes "pick and place". In **Edit plan**, open the **Library** tab in the right
panel, click an item, then click on the plan. Each click places another copy.

- **Standard library.** SPACE ships with `standard-library/assets/`: **one JSON file per asset**, in
  a folder per category. Branded machines (e.g. Trotec Speedy 400, Bambu Lab X1E, Brother
  PR1055X) carry the maker's published specs and links to them. Generic items (tagged
  *typical* in the Library tab) carry typical values for that kind of machine.
- **Import library…** adds a library file, or a single asset file (it joins **My assets**).
  Imported libraries are saved with the app and appear under the built-in one.
- **Save project tools as library** downloads the current project's tools and safety
  items as a library file, so a space you have configured can seed the next one.

A placed asset becomes an ordinary element in the project. You can edit it in the
Element Builder (draw its real footprint, work zones…), and the simulations and scoring
use its values. Changing a library later does not change elements that are already placed
(see [Versions](#versions)).

## Editing the standard library in the app

Run the app from the SPACE dev server (`npm run serve`, or `python app/serve.py`).
Then:

1. **Edit plan → Library.** Every standard item has an **Edit** button.
2. **Edit** opens the Element Builder on that item, without adding it to your project.
   Draw its real footprint (several shapes for an L-shaped machine, a stand, a table),
   its operator, maintenance, material and kickback zones, and adjust its values.
3. **Save to standard library** writes `standard-library/assets/<category>/<id>.json` straight
   away. It keeps the maker, model, specs, sources and notes, adds the drawn `footprint`,
   and rebuilds `index.json`. Items with a drawn footprint show a **footprint** tag.
4. Already placed something and adjusted it on the plan? In its panel, **Save to standard
   library** writes it back. A tool you made yourself shows **Add to the standard
   library**: pick a category, and it becomes a new file.
5. When you're done, review the changed files (`git diff`) and publish them.

Saving only works from the local dev server. It accepts writes only from its own page
and only inside `standard-library/assets/`, and keeps a save only if `npm run assets:index` accepts the
file (otherwise the old file is put back and the reason is shown). Anywhere else (a static host, a file opened from
disk), **Save** downloads the file. Put it in the right category folder and run
`npm run assets:index`.

## Versions

Every library item has a version number (`rev`), the date it was saved and a short history.

- **Saving a change makes the next version.** The note lists what changed. Saving is refused
  when someone else saved the item since you loaded it, so nobody's change is lost.
- **Editing a file by hand** works too: `npm run assets:index` sees that the values changed and
  gives the item its next version. Add a note with `npm run assets:index -- --note "…"`.
- **Every version is kept.** `npm run assets:index` saves a copy of each item's current version in
  `standard-library/assets/versions/<id>/<rev>.json`. Copies of older versions never change: the index
  records each one's fingerprint, and `npm test` fails if one is edited. To change an item, change
  its file; that makes a new version with its own copy.
- **Who published it.** Each history entry can say who published that version and who approved it
  (`"by"` and `"approvedBy"`, as `{ "github": "…", "name": "…", "space": "…" }`). The item's
  dialog in the app lists them. When contributions arrive by pull request, these are filled in
  from GitHub when the pull request is merged.
- **Pick a version.** Open an item (Library page, or Library item info on a placed item). Its
  Versions list shows what each version changed and who published it. **Use this version**
  moves the project's copies to it, older or newer, after showing what changes; values you changed
  in the project are kept unless you tick Replace yours. The library itself doesn't change.
- **Contribute from another space.** Library → **Contribute…** (`#/contribute`) lists the items you
  made, your My library items and workstations, and standard items whose values you changed. Tick
  them, give new ones a category and add a source link, then download one .zip. Unzip it and drag
  its folders onto the library folder's upload page on GitHub (the page links to it); GitHub opens
  a pull request from your fork. Paste the text the page writes into the pull request. A check
  comments within a minute or two with anything to fix and a field-by-field list of the changes
  (rules: [.github/CONTRIBUTING.md](../../.github/CONTRIBUTING.md)). The maintainer reviews and
  merges; on merge each item becomes its next version, credited to you and the approver. Library
  data is CC BY 4.0 ([standard-library/LICENSE.md](../../standard-library/LICENSE.md)).
- **Git has the rest:** the full diff of every change, and review before a change is accepted.

**Projects stay on the version they were made with.** A placed item keeps its own values, and
the project file carries a copy of each library item it uses, at that version. When the library
has a newer one, the Equipment and Library pages say so, and **Review changes…** shows each
value before and after:

- **Update** takes the new values. Anything you changed in the project is kept, unless you tick
  *Replace yours*. The item stays where it is on the plan; Undo reverses it.
- **Keep version *n*** leaves it and doesn't ask again until a later version.

Items placed before versions were recorded are listed separately when they differ from the
library. For those SPACE can't tell whether you or the library changed a value, so nothing is
ticked for you.

The **Library** page (`#/library`, or **Manage** on the Equipment page) lists every item.
Its filters find branded items without a datasheet, items whose work zones are a first guess, and
items newer than this project's. Click one for its values, datasheets, sources and history.

## Contributing to the standard library

1. Change the item (in the app, or its file), from the maker's published figures.
2. Link the datasheet or manual. **Link to the maker's page; don't copy the PDF into the
   library**, since most makers don't allow it to be republished.
3. Say in `valueNotes` which values are published, measured or estimated.
4. Run `npm test`. It refuses invalid files and an out-of-date index.
5. Send a pull request. One item per request is easiest to review. If two people changed the same
   item, git reports a conflict in that file; keep both sets of values that apply, use the higher
   version number, and run `npm run assets:index` again.

Without the dev server, **Save** downloads the item's file with its new version number; attach
that to the request.

## The standard library folder

```
standard-library/assets/
  categories.json            ← library name, maintainer, repository (for the upload link), licence, the category list (order = Library tab order)
  index.json                 ← generated: the list of files the app loads, and every saved version
  versions/<id>/<rev>.json   ← generated: a copy of each published version (old ones never change)
  laser/trotec-speedy-400.json
  3d-printing/bambu-lab-x1e.json
  textile/brother-pr1055x.json
  wood/table-saw.json        ← generic ("generic": true)
  …
```

**Adding, editing or removing an asset**

1. Add, edit or delete a file in the right category folder. The file name is the asset's
   `id` plus `.json`, and its `category` must match the folder.
2. Rebuild the list the app loads:
   ```
   npm run assets:index
   ```
   It checks every file and refuses invalid ones with the reason. `npm test` fails if
   `index.json` is out of date.
3. Reload the app. The Library tab shows the change.

**Contributing a machine.** Use the maker's spec sheet or manual for the footprint, power,
weight and exhaust; put the links in `sources` and say in `valueNotes` which numbers are
published, measured or estimated. Never guess a number into a spec field: leave it out.
The noise level is the one value makers rarely publish. Measure it at the operator's
position (A-weighted, slow) while cutting, or cite a measurement.

### Asset file (`kind: "space-asset"`)

```json
{
  "kind": "space-asset",
  "version": 1,
  "id": "trotec-speedy-400",
  "category": "laser",
  "label": "Trotec Speedy 400 laser engraver",
  "short": "Speedy 400",
  "make": "Trotec",
  "model": "Speedy 400 (CO2)",
  "elementClass": "tool",
  "widthFt": 4.7, "depthFt": 3.1,
  "risk": 3, "noiseDba": 65, "usageShare": 0.4,
  "flammability": 3, "fumes": 4, "chemical": 1,
  "ppe": ["eye", "training"],
  "safetyPractices": "Never leave a running job unattended; exhaust on before cutting; …",
  "specs": { "widthIn": 56.2, "depthIn": 37.5, "heightIn": 42.2, "weightLb": 684,
             "workArea": "1016 x 610 mm", "exhaustCfm": 235, "laserPowerW": 120 },
  "sources": ["https://www.troteclaser.com/en-us/laser-machines/laser-engraver/speedy-400-trotecs-fastest-laser-engraver-cutter"],
  "valueNotes": "Footprint, weight, power and exhaust from Trotec's datasheet. noiseDba is estimated (not published)."
}
```

### Workstation kit (`kind: "space-kit"`)

A workstation saved to a library: a table with what sits on, above, under and at it, in one piece.
Make one in Edit plan (select the items → **Make a workstation**), then in the workstation's panel
choose **Save to My library** or **Add to standard library**. Place it from **Edit plan → Library →
Workstations**: one click puts down the whole station, and a second click another copy of the same
kind (edits to one apply to all, as for any workstation).

Standard kits live in `standard-library/assets/workstations/<id>.json`. Each member names a standard item by
`ref.id`, so the kit always uses that item's current values; the kit stores only the arrangement.

```json
{
  "kind": "space-kit", "version": 1, "id": "sticker-production-bench", "rev": 1, "updated": "2026-12-26",
  "category": "workstations", "label": "Sticker production bench",
  "description": "4 items: Workbench, Bambu Lab X1-Carbon, Shelving 4ft, Task chair.",
  "widthFt": 6, "depthFt": 4.4,
  "members": [
    { "slot": "a",  "anchor": true, "ref": { "id": "workbench" },           "dx": 0,  "dy": 0,    "drot": 0, "w": 6, "h": 2.5 },
    { "slot": "s1", "ref": { "id": "bambu-lab-x1-carbon" },                 "dx": -1.5, "dy": 0,  "drot": 0, "w": 1.3, "h": 1.3 },
    { "slot": "s2", "ref": { "id": "shelving-unit-48x24" }, "level": "above", "dx": 1.5, "dy": -0.6, "drot": 0, "w": 4, "h": 2 },
    { "slot": "s3", "ref": { "id": "task-chair" },                          "dx": 0,  "dy": 2.15, "drot": 0, "w": 2, "h": 2 }
  ],
  "history": [ { "rev": 1, "date": "2026-12-26", "note": "Added" } ]
}
```

- `dx`, `dy` (feet) and `drot` (degrees) are each member's place relative to the anchor; `w`, `h`
  its size in the kit. `level` is `above` or `under`; `chair.pairSlot` ties a chair to one member.
- A standard kit may use only standard items. Add any custom item to the standard library first
  (the save says which). In **My library** a kit can also carry an item inline (`asset` instead of
  `ref`).
- Saving the station again (from a copy placed from the kit) makes the kit's next version. Stations
  already placed keep their arrangement; their items follow the usual item versions.
- `npm run assets:index` refuses a kit whose members aren't in the library, and an item file in
  `workstations/`.

### Library file (`kind: "space-asset-library"`)

For sharing a whole set in one file (Import library…, Save project tools as library):

```json
{
  "kind": "space-asset-library",
  "version": 1,
  "name": "Wood shop basics",
  "description": "Optional text.",
  "categories": [ { "id": "wood", "label": "Woodworking" }, { "id": "safety", "label": "Safety equipment" } ],
  "assets": [ { "id": "miter-saw", "category": "wood", "label": "Miter Saw (sliding compound)", "elementClass": "tool",
                "widthFt": 4, "depthFt": 2.5, "noiseDba": 98 } ]
}
```

A library file may also carry `"kits": [ … ]` (workstation kits, as above); **Export** on My
library includes them.

Assets with problems are skipped and reported on import; the rest are still imported.

### Asset fields

| Field | Required | Meaning | Becomes (element field) |
|---|---|---|---|
| `id` | yes | Stable id. In `standard-library/assets/`: lowercase letters, digits and `-`, equal to the file name. A second copy placed gets `_2`, `_3`… | `id` |
| `label` | yes | Full name | `label` |
| `short` | no | Short name on the plan; also matched by usage logs | `short` |
| `elementClass` | yes | `"tool"`, `"amenity"` (safety items, sinks…) or `"furniture"` (tables, shelves, carts, cabinets, chairs) | `elementClass` |
| `category` | no | Groups the item in the Library tab (an id from `categories`) | — |
| `widthFt`, `depthFt` | yes | Footprint in feet | `wReal`, `hReal` |
| `risk` | no | Risk level 1–5 (tools) | `risk` |
| `noiseDba` | no | Operating noise at the operator (1 m), dBA | `dba_active`, `variableAttrs.noiseDb` |
| `usageShare` | no | Share of open hours the machine runs (0–1) | `schedule_prob` |
| `flammability` | no | 0–4: fire hazard (dust, sparks, heat, open flame) | `variableAttrs.flammability` |
| `fumes` | no | 0–4: smoke / fumes / odor | `variableAttrs.smellFumes` |
| `chemical` | no | 0–4: chemical exposure | `variableAttrs.chemical` |
| `ppe` | no | Required PPE keys (list below) | `variableAttrs.ppe` |
| `safetyPractices` | no | Mandatory practices, free text | `variableAttrs.safetyPractices` |
| `operationRisk` | no | Operation-specific risk 1–5 | `operationRisk` |
| `subtype` | furniture | `table`, `shelf`, `cart`, `cabinet` or `chair`. Tables, shelves and carts hold benchtop machines; a chair can tuck under a table. For furniture, `flammability` means what's stored on it: 0 nothing, 1 parts & tools, 2 combustible stock (wood, paper, plastics, filament), 3 flammable liquids | `subtype` |
| `subtype` | amenities | The subtype decides the group. **Safety:** `fire_extinguisher`, `eyewash`, `shower`, `first_aid`, `fume_hood`, `fume_extractor`, `sand`, `aed`, `spill_kit`, `flammables_cabinet`. **Amenities:** `kiosk`, `display`, `sink`, `trash`. **Building:** `floor_drain`. Your own subtype counts as safety | `subtype` |
| `coverageFt` | amenities | Reach in feet: a hood's or extractor's capture reach; for an extinguisher, the NFPA 10 distance of its classes (shown on the fire heatmap) | `coverage` |
| `extinguisherClasses` | extinguishers | Fire classes it's rated for, from its label: ABC `["A","B","C"]`, CO₂ / clean agent `["B","C"]`, Class D `["D"]`, wet chemical `["A","K"]`, water `["A"]`… | `extClasses` |
| `fireClasses` | no | Fire classes the item can start: `A` ordinary combustibles, `B` flammable liquids / gases, `C` energized electrical, `D` combustible metals, `K` cooking oil. Code checks want an extinguisher rated for each within its NFPA 10 distance. Without it, estimated from `flammability` and `specs.power` | `fireClasses` |
| `hotWork` | no | `true` for welding, cutting, torches and grinding: combustible storage must stay 35 ft away | `hotWork` |
| `arcFlash` | no | `true` for arc welders and plasma cutters: the arc light must be screened from anyone within 20 ft | `arcFlash` |
| `building` | no | `true` for a building service (air compressor): fixed in place, still counts for noise and fire | `building`, `fixed` |
| `make`, `model` | no | Manufacturer and model | `library.make`, `library.model` |
| `specs` | no | Spec-sheet values: `widthIn`, `depthIn`, `heightIn`, `weightLb`, `power`, `exhaustCfm`, `clearanceIn`, … (`exhaustCfm` counts as built-in fume capture in Code checks) | `specs` |
| `sources` | no | Links to the spec sheet / manual / measurement | `sources` (shown in the element's panel) |
| `valueNotes` | no | Which values are published, measured or estimated | `library.valueNotes` |
| `generic` | no | `true` for typical values (not one model) | `library.generic` |
| `footprint` | no | Drawn in the Element Builder: `shapes` (rect / circle / polygon) and `principalAxis`, `operatorFootprints`, `maintenanceFootprints`, `kickbackVectors`, `materialVectors`. Positions and sizes are % of the footprint box (`widthFt` × `depthFt`); a radius is % of its shorter side. | `shapes`, `principalAxis`, the zone lists |
| `rev` | no | Version of the item's values; 1 if absent. (`version` is the file format, always 1) | `library.rev` |
| `updated` | no | Date of this version | — |
| `history` | no | `[{ "rev", "date", "note" }]`, one entry per saved change | — |
| `benchtop` | no | `true` for machines that sit on a table or shelf (desktop 3D printers and lasers, solder stations, embroidery and sewing machines…). On a surface it isn't an overlap and takes no extra floor; it still counts for noise, fire, fumes and its own workstation checks | `benchtop` |
| `description`, `color` | no | Notes; outline colour on the plan | same |

PPE keys: `eye`, `hearing`, `gloves`, `respirator`, `faceshield`, `closedtoe`, `apron`,
`noLoose`, `training`.

## About the values

- **Branded items:** footprint, weight, power, exhaust and work area come from the maker's
  published specs (see `sources`). Noise is published for some machines; otherwise it is a
  cited measurement or an estimate, and `valueNotes` says which.
- **Generic items:** typical values for each kind of machine, so a new layout gives
  sensible results straight away. Noise is the midpoint of published operator-position
  ranges for the machine type.
- **Measure your own machines** and update `noiseDba`: noise results are only as good as
  these numbers. *Code checks → Noise* compares the model with your meter readings.
- **Coverage** follows common code limits: NFPA 10 travel distances for extinguishers
  (75 ft Class A, 50 ft near Class B hazards) and ANSI Z358.1's "within 10 seconds" for
  eyewash and showers (about 55 ft).
- **Fire, fume and chemical ratings** (0–4) are SPACE's own relative scale, not code values.

## Standard, custom and My library

Every item in a project shows where it came from:

- **Standard**: placed from the standard library (no tag in the lists).
- **Custom**: made in this project (Element Builder, the table / shelf form, an equipment-list
  CSV line that matched nothing). Tagged *Custom* in the Elements list, on the Equipment page and
  in the asset list; the asset list CSV has a **Source** column.
- **My library**: placed from, or saved to, My library. Tagged *My library*.

**My library** keeps your own items for every project in this browser. It is not the standard
library: nothing is written to `standard-library/assets/`. In Edit plan, select a custom item and use
**Save to My library** in its panel (Source); it then shows in the Library tab under *My library*,
ready to place in any project. **Export** (next to *My library* in the Library tab) downloads it as
a library file, to back it up or import on another computer; **×** removes an item from it.

## Documentation links and water

An asset can carry **documentation links** (`"docs":[{"label":"Manual","url":"https://…"}]`): the
manual, install guide or maker's page. They show as **Docs ↗** in Edit plan's Library tab and as
links in a placed item's panel; set them in the Element Builder (Basic › Documentation links) or
in the item's **Info**. A label with *datasheet*, *spec sheet* or *brochure* in it counts as the
item's datasheet on the Library page.

**Water** (`"water":{"drain":true,"leak":3}`): whether the machine needs a floor drain, and its
leak / splash risk 0–4 (leak reach 3 ft + 3 ft per level). Set in the Element Builder › Variable
attributes. Used by Work zones › Water: drains and leaks.

