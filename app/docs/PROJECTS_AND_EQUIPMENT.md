# Projects and the equipment list

> Recommendations only; see the [disclaimer](DISCLAIMER.md).

SPACE keeps several makerspaces in one browser. Each **project** has rooms, an **equipment
list** (bill of equipment) for each room, and the floor plan you arrange that equipment on.
You can build the list first and arrange it later.

## Pages

| Page | Address | What it's for |
|---|---|---|
| **Projects** | `#/projects` | Open a project, start a new one, rename, duplicate, delete. |
| **Equipment** | `#/equipment` | The equipment list: rooms, what's in each, what sits on which table, and which drawn room each list room is. |
| **Library** | `#/library` | Every library item with its version, datasheet, work zones and use in this project ([versions](ASSET_LIBRARY.md#versions)). |
| **Contribute** | `#/contribute` | Send items you made, or values you corrected, to the shared standard library: tick, download a .zip, upload it on GitHub ([how](ASSET_LIBRARY.md#versions)). |
| **Asset list** | `#/assets` | Every item with its library specs; CSV export, print or PDF. |
| **Layout & analysis** | `#/layout` | The plan, the score, code checks, traffic (the former home page). |

**Edit plan** opens over any of them. **Done · see the score** closes it and opens Layout & analysis.

## Projects

- **New project.** You can start blank, from a floor-plan image, or from an equipment-list
  CSV. A new project has one layout and an empty list.
- **Open a project file.** This adds a project exported earlier (the `…__project.json` file,
  which includes its floor-plan images).
- **Storage.** Projects are saved in this browser. The open project uses the app's usual
  autosave; the others are stored beside it. Opening another project saves the open one
  first, then swaps the other in and reloads the page. **Export** a project to back it up
  or move it.
- **Existing work.** The first time this version opens, the workspace already in the
  browser becomes your first project. Nothing is lost.

## Floor plans

A project can have several **floor plans**, for rooms that aren't next to each other: another
building, another floor, or a room on its own. Each floor plan has its own image, scale,
walls, doors and rooms, and is edited and checked on its own. The equipment list, the
layout alternatives and the traffic datasets belong to the whole project.

- **The floor-plan bar** sits above the plan on Layout & analysis. Click a floor plan to show
  it; **+** adds one; double-click the one shown to rename it. Its **···** menu imports or
  replaces that floor plan's image, renames, adds or removes a floor plan.
- **Edit plan** has a **Floor plan** picker in its top bar, so you can switch while editing,
  and an **Image** menu to import, replace, recalibrate or remove the floor plan's image
  (a green dot means it has one). Grid, units, snapping and Lock angles are under **Drawing**.
  Choosing an item in the Add panel's Equipment tab whose room is on another floor plan switches to it.
- **Snap items to walls** (Drawing, on by default): an item dragged or placed within about a
  foot of a wall lines up with it (to the nearest quarter turn) and sits flush against the
  wall's face, and goes into the corner when a second wall meets it. Hold **Alt** while
  dragging to place it freely. An item drawn partly inside a wall is flagged in the analysis
  (Work zones › Nothing through a wall: FAIL); wall-mounted safety items are left out.
- **Selecting several:** Shift- or Ctrl-click adds an item (or wall, door, room) to the selection, and again takes it out; Shift-drag on empty floor draws a box that adds to it; drag any selected item to move them all. Ctrl-drag still pans.
- **A room from walls you already drew.** With the **Room** tool, click (don't drag) inside a
  closed outline of walls: it becomes a room. A wall whose end rests on another wall's middle
  counts as joined (that wall is split there); short stubs inside are ignored. Click inside each
  part of a divided outline to make several rooms. If the walls don't quite meet, it says so.
- **Construction lines** (a wall type) are guides for drawing: they don't make, close or split
  rooms, and people and sound pass through them.
- **Units.** Drawing › Units (ft-in or m) sets the unit for this floor plan everywhere: in Edit plan
  and on Layout & analysis. A new plan starts in the unit its image was calibrated in.
- **Wall locks.** In a wall's panel, the 🔓 icons beside **Length** and **Direction** lock that
  value. Drag a corner and its locked walls come with it: a length-locked wall keeps its length, an
  angle-locked wall stays parallel, a wall with both moves as one piece. Unlocked walls stretch.
  Typing a new value in a locked field still changes it. **📌 Fix in place** holds a whole wall still
  (both corners); a **corner's** panel has **📌 Fix this corner** (drawn as an amber square). Fixed
  walls and corners stay put while you move everything around them; click again to unfix. Locked
  walls show 🔒 / ∠🔒 / 📌 on their dimension. Dragging a **wall** that has one fixed corner swings
  it round that corner (stretching, unless its length is locked); the locked walls at its other corner
  come along. A wall with both corners fixed stays put.
- **Welding curtain** is a wall type: it closes off a hot-work area, screens arc light and shields
  combustibles behind it from the 35 ft hot-work rule, but doesn't stop sound.
- **Lock.** With something selected, **Lock** (left rail) locks just that: an item can't be
  dragged (🔒 in its panel), a wall or corner is fixed in place, a room's walls are fixed. Click
  it again to unlock. With nothing selected it offers **Room layout** (walls, corners, rooms,
  doors and windows: they can't be dragged, deleted or drawn on, and the drawing tools grey out;
  also under Layers) and **All equipment**. Locks are saved with each floor plan.
- **The tool rail** on the left: **Select** (S or V: click to pick items, walls and rooms without
  moving them), **Drag** (D: press and drag to move what you pick; a click never nudges it),
  **Pan** (P or H, or hold Space) · **Lock**,
  **Duplicate** (Ctrl+D: a copy of the selected items goes just to their right), **Delete** (the
  Delete key; equipment-list items come off the plan and stay on the list) · **＋ Add** (shows or
  hides the Add panel) and **Build**, a flyout with Wall, Curve, Room, Door and Window (keys W, C,
  R, O, N). While a drawing tool is on, the Build button shows it; click it or press Esc to go
  back to Select.
- **Images.** Each floor plan's image is calibrated separately (the scale can differ).
- **Equipment.** Each item stands on one floor plan. Linking a list room works the same way;
  the link menu groups the drawn rooms by floor plan, and a room's pill names its floor plan.
  Moving an item to a room on another floor plan takes it off the plan, into the new room's
  To place list.
- **Alternatives.** An alternative can put an item on a different floor plan (move the
  welder to the other building in Layout B only).
- **Scores.** The sims, code checks and score are for the floor plan shown. Each floor plan's
  score shows in the bar, and **Facility** is their mean (FAIL if any floor plan fails). Every
  drawn floor plan is scored by itself when the project opens; click **Facility ↻** to score them
  all again (after moving equipment between buildings, say). A floor plan with nothing on it isn't
  counted.
- **Removing a floor plan** deletes its image, walls and rooms; its equipment goes back to
  To place.
- **Project files** carry every floor plan with its image inside, so one `…__project.json`
  is the whole project. Older two-file exports (project + image) still import.

## The equipment list

Each **list room** (Wood shop, Digital fab…) holds its items.

- **Adding items.** Drag one in from the library, press **＋** (it goes to the room you
  clicked last), type a name in a room's add box, or paste a whole list with **Import list…**. Items from the library
  arrive with their make, model, size, noise, risk and specs. An item that isn't in the
  library is added with a typical size (3 × 2 ft), which you can change in Edit plan.
- **Tables, shelves and carts hold items.** Drop a benchtop machine on a table's row and it's
  listed on that table. When the table goes on the plan, its items go with it.
- **Quantities.** Identical items share one row (×3). Click ▸ to see each one with its tag.
- **Asset tags.** Each item gets a permanent tag: the room's prefix plus a number, such as
  `WS-03`. The tag stays the same when the item moves, so a QR label or a kiosk can point
  at it.
- **On the plan** shows where each item stands:

  | Status | Meaning |
  |---|---|
  | Placed | On the plan, in its own room. |
  | To place | On the list, but not on the plan yet. |
  | In *another room* on the plan | Standing in a room linked to a different list room. |
  | Room not on plan | Its list room isn't linked to a drawn room yet. |
  | *k* of *n* placed | A grouped row where only some are placed. |

- **Tables and workstations.** A workstation is one ⬡ row with its items listed under it; an item
  shown elsewhere carries a ⬡ tag with its station's name, and a table with no tag is just a table.
  Where an item comes from (standard library, My library, custom) shows when you point at its name. A
  placed table's **···** menu has **Make it a workstation…** (what's on it joins), and a member's
  has **Take out of** *its workstation*. The station row's own **···** has **Duplicate the
  station** (**Add another station** when there are several), Show on the plan, Rename, Save to My
  library, Ungroup and Delete the station. Stations made one at a time with the same items (say four
  desks, each a table and a chair) are separate kinds at first, and the row says "same items as 3
  others". **Group with 3 matching stations** in its **···** (or in the station's panel in Edit plan)
  makes them one kind: one row (×4), and a change to one goes to all of them. They take the
  arrangement of the station you grouped from.
- **A wrong scale.** In Edit plan, click a wall whose real length you know, open **Scale off? Rescale
  the building from this wall** in its panel and type the real length. The whole building grows or
  shrinks to match; doors, windows and equipment keep their sizes and move with the floor.
- **Library versions in Edit plan.** A standard-library item's panel shows a bar under its name:
  when the library has a newer version, **Update all copies** takes it (your own changes are kept;
  **Review…** to choose); when you changed it here, **Save as v**N saves the next version to the library
  on this computer and **Publish…** sends it to the shared library (Contribute page).
- **The Layout page's Tools list** has a picker above the filter: **This floor plan**, **Whole
  project** (every floor plan) or one room from the equipment list. An item on another floor plan
  shows that floor plan's name; click it to open it there.
- **Stations of one kind are identical.** Put an item on a station's table (drop it on the table's
  row, or ··· › Put on a table) and every station of that kind gets one. A station item's **···**
  has **Take out of all 4 stations · keep only this one** (the copies in the others are removed;
  dragging the row onto its room does the same) and **· keep all 4 copies** (they become separate
  items). Deleting a station item deletes it from every station. An item that only sits on a
  station's table has **Add to ⬡** *station* and **Take it off the table**. To make one station
  different, use **Make this one different** in its panel in Edit plan: it becomes its own kind.
- **Duplicate.** The row's **···** › **Duplicate** (**Add one more** on a grouped row) puts a copy
  beside the item on the plan, or adds it to the list if the item isn't placed. What sits on a
  table isn't copied. Inside a workstation it's **Duplicate this item only**; to copy the whole
  station use the station row's **···**.
- **Moving.** Drag a row to another room, or use the row's **···** menu (Move to room, Put on
  a table or shelf, Take off the plan, Copy to another layout, Delete). If an item standing
  in its old room moves to a different room on the list, it comes off the plan and waits in
  the new room's **To place** list.
- **Place automatically.** This packs a linked room's unplaced items into the room on the
  plan. It puts big items and tables first, keeps about a 3 ft aisle where it can, and stays
  1 ft from the walls. Items listed on a table go on it, and chairs pull up to the tables.
  Undo reverses it.
- **Not in a room.** Items on the plan outside every linked room, or kept in storage. They
  still count on the asset list.

### Import list

**Import list…** adds many tools at once:

1. Paste them, one per line, or open a file. Quantities are read (`2x drill press`,
   `Prusa MK4 x3`, `Band saw (2)`, `Sink 1x`). A line ending in a colon names the room for the
   lines under it, and so does a paragraph's first line that names a room ("Wood Room",
   "The Hub", or a room already in the project). Spreadsheet cells and CSV files work too.
2. **Match to the library** shows each line beside its best library item:
   - **Match** or **Likely**: the name, or make and model, was found.
   - **Check**: a partial match, several equally good ones, or a stand-in for another maker's
     machine. Pick another from the list, or **Search…**.
   - **New**: not in the library. Give it a size, a kind and, if you have one, a datasheet
     link. It can also be saved to My library, or added to the standard library (from the
     SPACE dev server).
3. **Add** puts everything on the equipment list, making rooms as needed. One Undo reverses
   it (an item added to a library stays there).

### CSV format

The first row is a header. These column names are recognised (case doesn't matter):

| Column | Also accepted | Required |
|---|---|---|
| `Item` | equipment, name, tool, asset, description | yes |
| `Room` | location, area, space | no |
| `Qty` | quantity, count, # | no (default 1) |
| `Make` | manufacturer, brand | no; helps matching |
| `Model` | model number | no; helps matching |
| `Library ID` | asset id, library item, id | no; picks that library item exactly (its file name, e.g. `bambu-lab-x1e`) |
| `Notes` | note, comment(s) | no; ignored by the import (for your own review) |

Commas, semicolons or tabs work as separators. A room that doesn't exist yet is created.
Rows are matched to the library by Library ID first, then make and model, then name, and shown
for review before anything is added. A prepared list with Library IDs imports with no picking;
`testcase/invention-studio/invention-studio-equipment.csv` is an example.

```
Room,Item,Qty,Make,Model
Wood shop,Table saw,1,SawStop,PCS31230
Digital fab,3D printer,4,Bambu Lab,X1E
Textiles,Embroidery machine,1,Brother,PR1055X
```

## Linking rooms

A list room and a room drawn in Edit plan are **linked** on the Equipment page. Each list
room's pill (**Not on the plan · Link…**, or **On the plan · *area***) opens a list of the
drawn rooms; pick one. A drawn room with no list room shows in a banner at the top:
**Add it as a list room**, **Link to a list room…**, or **Not an equipment room**; when
names match, **Link by matching names** does them all. You can also link from the room's
panel in Edit plan.

- Linked rooms share one name: renaming either renames both.
- A drawn room can be marked **Not an equipment room** (a corridor, an office, storage).
- Drawing a new room in Edit plan selects it, and its panel asks which list room it holds.
  You can skip this and link it later on the Equipment page.
- An older project with rooms already drawn gets one list room per drawn room, linked and
  named the same.

## Edit plan

- **The Add panel** (left, next to the rail) has two tabs. **Equipment:** **To place** lists, by
  room, what's on the list but not on the plan; click an item, then click on the plan.
  **Everything** lists every item; click one to find it on the plan. Rooms with nothing left to
  place fold to one line. A workstation is one ⬡ row: click it to see its items (double-click
  selects the whole station). A table shows how many chairs sit at it, and a chair the table and
  side it's at, or "loose". **Library:** search, filter by family (Machines, Safety, Amenities,
  Building, Furniture), click to place; ⓘ opens an item's datasheets, versions and (standard
  items) Edit footprint and values. While a drawing tool is on, the Add panel shows what it
  draws next: wall type (with its STC), thickness, door style and width, window glazing and width.
- **Dropping an item into another room.** If you place or drag an item into a room linked
  to a different list room, Edit plan asks: *Move it to that room's list*, or *Keep it on
  its own list*. If you keep it, it's flagged as being in another room. Tick **Always move**
  to stop being asked.
- **Library on the plan.** An item placed from the library joins the list of the room it
  lands in.
- **＋ Table or shelf…** (also **Table, shelf or storage** in the Element Builder) makes a
  table, shelf, cart, cabinet, chair or mat at any width × depth, with what's stored on it, how
  many, and its list room. In Edit plan the next click places the first one; the rest wait
  in To place. **Edit** on one in the Element Builder changes its size, type or name. A **mat**
  is walkable (never an obstacle) and can carry an activity zone, such as a VR area or a class
  area; see [Work zones](WORK_ZONES.md).
- **Element Builder › Edit existing** lists the elements of the room you're working in (the
  selected room, the selected item's room, or the last room you selected). Its menu switches
  to this floor plan, another room, or the whole project, and there's a search box. Walls,
  doors and windows are edited in Edit plan, so they aren't listed.
- **An item's panel** (Edit plan, right side) is in the same order for every item. Click a
  section's title to fold it; a folded section shows a one-line summary.
  - **Header:** the name, what it is and where it comes from, chips (tag, 🔒 locked, the table a
    chair sits at, room, warnings), and **⟳ Turn 90°**, **Builder** (Element
    Builder) and **⋯** (Take off the plan, Delete from the project, Select the whole station,
    Library info). An item inside a workstation starts with a ⬡ *station* › *one item* link back
    to the station. Lock, Duplicate and Delete are on the rail.
  - Below the header are three tabs. **Here** (open each time you select an item) is this one
    item: what it's doing now, its station and where it is. **Every copy** (with how many there
    are) is what every copy of the item is: changes there apply to all of them. **Record** is the
    tag, list room and library. ⋯ › Save to library… opens Record.
  - **Here:** **In active use** (machines), **Running** (fume hoods and extractors: off captures nothing),
    or **In use now** (a table with chairs, an activity zone).
  - Items come in families: **machines**, **safety** (extinguishers, eyewash, ventilation,
    flammables cabinet…), **amenities** (sign-in kiosk, TV, sink, trash), **building services**
    (air compressor, floor drain: fixed in place) and **furniture**.
  - **Here:** **Inside** *the station*, if the item is in one: what changing it does (and whether every copy
    of the station follows), **Back to the station** and **Take it out of the station**.
  - **Here:** position, turn (⟲ / ⟳ 15°, Shift for 90°) and size of this one item (a
    chair's seat, with **Select the table →**; a shelf's level). Changing the size of one copy
    makes it its own type. Selecting a chair draws a line to the table edge it sits at; a
    table's **In use now** box lists its chairs. **Layers › Chair seats** shows every chair's
    link and rings loose chairs in amber.
  - **Every copy:** settings shared by all copies, such as a table's type and what is stored on
    it, sits on a table, activity zone. Machines also have **Fire classes it can start** (A–K, with
    the extinguishers that put them out), **Hot work** and **Arc flash**; an extinguisher has
    **Rated for** (the classes on its label). With more than one copy, **All *n* copies** is the default;
    pick **Only this one** first to change just this copy (it becomes its own type, and the others
    keep theirs). Rare settings are under **More options**.
  - **Every copy › Values:** noise, risk, fire, fumes, chemical, share of hours in use, PPE,
    documents. Change them in the Element Builder.
  - **Record:** tag (its asset number, from the list room's prefix), list room, where it comes from and its version, and
    saving it to My library or the standard library.
  - **Take off the plan** (same as Delete: it stays on the list as To place) and **Delete from the
    project** (it leaves the list, the asset list and the plan) are under **⋯**.
- **With nothing selected** the right panel is an overview of the floor plan: **Checks** (the
  safety and spacing rules: each rule passes, warns or fails; click a finding to select the item;
  a rule's limit, such as the minimum gap between tools, can be changed; **Full code checks
  report…**), **Rooms** (area, max occupancy, items placed) and **Locked** (unlock the layout or
  every item).
- **Several selected:** **Turn 90° together**, **Arrange** (align left, centre, right, top,
  middle or bottom; space evenly across or down, for three or more; locked items stay put), the
  **Workstation** section, and the type of selected walls and windows.
- **Heatmaps** are a pill at the bottom of the plan: Off, ADA, Egress, Noise, Fire, Fumes. Its
  explanation shows above it while one is on.
- **Walls:** the subtitle says which rooms it belongs to (click to select one). Types show their
  STC; STC and thickness are on one row; **Fix in place** is a tick box. **Doors:** style, width
  and the flip buttons, then **Leads to**.
- **Rooms:** Delete on the rail removes the room area only. **Select its walls & doors** selects
  the room with its own walls (not shared ones) and their doors and windows, so Delete removes
  them together.
- **A room's panel** shows its list room, how many of its items are placed, and **Place *n*
  automatically**. Ctrl+Z undoes it.

## Workstations

A workstation is a group of ordinary items that you use, move and duplicate as one, such as a
sticker production bench: a table, a shelf above it, a cutter and a heat press on it, and a chair.
Every item stays a normal item with its own tag, list row and simulation values. How it works in
detail, with diagrams: [Architecture › Workstations](ARCHITECTURE.md#workstations).

- **Make one.** In Edit plan, select the items (Shift or Ctrl-click, or drag a box), name it in
  the panel and click **Make a workstation**. What sits on their tables and the chairs at them
  join. The biggest table or shelf is the **anchor** (its main table). Workstations made before
  build 55 take their chairs the first time they're shown.
- **The station or one item.** Click any item of a station to select the **whole station**: its
  panel says ⬡ Workstation and lists its items, with Duplicate station, Turn 90°, its name, its
  copies, and ⋯ (Save to My library / standard library, Ungroup, Delete). To change one item,
  **double-click** it on the plan or pick it in that list; its panel starts with a ⬡ link back to
  the station, and **Esc** goes back up too.
- **A table, a table with a shelf, or just a shelf.** Set a shelf's **Level** to *Above* to put it
  over the bench (it takes no floor and isn't an overlap); a cabinet *Under* a table sits inside
  its footprint. A shelf alone can be the anchor, with tools on it.
- **Move and turn.** Drag the station to move all of it; **Turn 90°** in its panel turns it.
  Inside the station, drag an item to rearrange it.
- **Duplicate.** **Duplicate station** in its panel (or Ctrl+D with the station selected, or the
  station row's ··· on the Equipment page) makes another station of the same kind, chairs
  included. Deleting a whole station leaves its copies; deleting one item of it removes that item
  from every copy.
- **Copies stay in step.** Moving, resizing or changing an item, adding one (select the station's
  items and the new ones: **Add to …**), taking one out or deleting one does the same in every
  copy. **Only this one** makes a station a variant whose changes stay with it; **Make it match …
  again** joins it back.
- **On the Equipment page** a kind of station is one row ("Sticker production bench ×2") that
  opens into each station and its items. The asset list still lists every item.
- Saved with the project (autosave, undo, project files).
- **Reuse it in other projects:** in the workstation's panel, **⋯** › **Save to My library** (this browser)
  or **Add to standard library** (everyone; its items must be standard items). Then **Edit plan →
  Library → Workstations** places the whole station in one click. Format: `docs/ASSET_LIBRARY.md`
  › Workstation kit.

## Chairs

A chair is its own asset, but in the simulations it is where a person sits:

- **At a table** (tucked under it, within 1.5 ft of an edge, or picked in its **Seat** menu):
  while the table isn't in use it is tucked and takes no floor; in use, or in worst case, it takes
  a **seat zone** the chair's width and 1–2 ft deep at the table edge. People can still stand
  beside it. A table is in use when it, the chair, or an item on it is marked Active use (the
  table's panel has **In use now** once chairs are paired).
- **Doesn't tuck**: untick **Tucks under the table**, or put a cabinet *under* that side of the
  table; then the seat zone always counts.
- **Loose** (not at a table): it blocks walking where it's drawn, in every mode.

Details and diagrams: [Architecture › Chairs in the simulations](ARCHITECTURE.md#chairs-in-the-simulations).

## Configurations (layout alternatives)

A project starts with one configuration, **Current configuration**. The tabs in the top bar
switch between them. Each configuration keeps its own equipment list and records which items
are on its plan.

- **+** adds one: give it a name, and choose **a copy of** the configuration shown (the same
  equipment, placed the same way) or **the floor plan only** (the same rooms, walls and
  equipment list, with nothing placed: every item waits in To place).
- **Rename** a configuration by double-clicking its tab, or with **Rename…** in the ▾ menu on
  the tab shown (e.g. `XR_12_01_26_Current`). The menu also has **Duplicate** and **Delete…**.
- **Delete** removes a configuration's layout, and equipment that was listed only on it. The
  first configuration is the one the others start from, so it can be renamed but not deleted.
- **Adding an item.** It joins the list of the configuration you're working on.
- **Comparing.** On the Equipment page, **Compare with** lists what's only in one alternative
  or only in the other, with **Copy to…** buttons.
- **Removing.** **Remove from *this alternative* only** keeps the item in the others.

## Analysis

**Weights** (score card) set how much each bar counts. **Weights for** picks what you're editing:
**Every room (global)**, or one room use (Shop / vocational room, Classroom / training…). A use
with no weights of its own follows the global ones; edit a weight to give it its own set, or
**start from the suggested weights** (shops weigh fire, noise, fumes and work zones more;
classrooms weigh getting out, access and room to move more; these are a starting point, not from
a code). A room's use is set in Edit plan (select the room › **Used as**). A floor plan's weights
are its rooms' weights blended by floor area, and each bar shows the weight this plan uses
("→ 18% here"). Changing weights rescores every floor plan.

**Report (PDF)** (on the score card, in **···** › **Export report (PDF)…**, and under Checks in Edit
plan) first asks which **floor plans** and **configurations** to include (all of them are ticked;
**All** / **None** per group). With several configurations the report compares them on the cover
and gives each its own pages. It downloads one PDF with:

- a cover: the project, the configuration, the date, the score and gate, the key findings
  (critical issues and warnings) and each bar;
- for each floor plan: the plan with its equipment and rooms, how the score was built (each bar,
  its points and weight, the gate and any cap), every issue with why and the fix;
- a page per heatmap (getting out, accessibility, fire and first aid, noise, fumes): the heatmap
  over the plan with its legend, the heatmap's numbers, and the code checks behind it with the
  items they affect and their sources;
- the work-zone checks and the two layout bars, then the equipment list by room (tag, item, make
  and model, workstation, on the plan).

With several floor plans, every plan is in it; the project score is the average of the plans that
have something drawn. It takes a few seconds: each heatmap runs again for the report, then the one
you had on comes back.

The Issues list gets two kinds of notices from the equipment list:

- an item listed in one room but standing in another;
- items on the list that aren't on the plan, so no check includes them.

They're shown for information and don't change the score.

The **traffic time-lapse** (Layout & analysis → Traffic) adds:

- how many people are in each room at each moment, using the linked list rooms;
- a warning when people are working where it's 85 dBA or more (OSHA 1910.95 action level);
- buttons that jump to the busiest moment and the loudest workstation moment of the log.
