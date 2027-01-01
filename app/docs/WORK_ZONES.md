# Work zones

> Recommendations only; see the [disclaimer](DISCLAIMER.md).

Every machine, table and shelf can carry **work zones**: where people stand to use it and
what has to stay clear around it. SPACE checks them against each other on the floor plan
shown. The **Zones** heatmap draws them, and the **Work zones** bar of the score adds them up.

## The zones

| Zone | Means | Set in |
|---|---|---|
| **Operator zone** | Where the operator stands or works. | Element Builder › Operator / Risk Zones |
| **Maintenance zone** | Space that must stay clear so the machine can be serviced. | Element Builder › Operator / Risk Zones |
| **Kickback path** | Where a part could be thrown if something goes wrong: a cone, 30 ft long, stopped by walls. It may never happen; the aim is that it would hit as few people as possible. | Element Builder › Operator / Risk Zones |
| **Material zone** | Infeed / outfeed space for stock (checked like a kickback path). | Element Builder › Operator / Risk Zones |
| **Usable zone** (tables, shelves, cabinets) | The sides people use, and how deep. | The table / shelf form (＋ Table or shelf…, or Edit… in its panel) |
| **Activity zone** | A safety cell: an area people use that is closed to everyone else while in use (a VR / AR space, a robot or drone cell, a class area). | Element Builder › Activity Zone; Edit plan › an element's panel › Floor & activity zone; the table / shelf form for a Mat |

Zones are stored in % of the element's footprint, so they move and turn with it. A table's
usable zone is stored by side and depth, and an activity zone "around the item" by its distance
in feet, so both keep their size in feet when the item is resized.

## Walkable items

Any element can be marked **Walkable** (Element Builder › Basic, or the checkbox in its Edit plan
panel): a mat, floor tape, a rug, or a bare area. A walkable item is floor: it never blocks an
aisle, an ADA route or egress, machines can stand on it without an overlap, and it is never "in the
way" in the work-zone checks. **Mats** (the table / shelf form's Mat type, and the library's
anti-fatigue, VR / AR and foam-floor mats) are walkable.

## Access and view: kiosks, TVs and signs

Two settings for things with a front (the +y side; snapped to a wall, they turn to face the room).
Set them in Edit plan › the item's panel › **Access & view**:

- **Needs an accessible approach** (a sign-in kiosk, controls, a counter): clear floor in front,
  2.5 × 4 ft by default (ADA 305: 30 × 48 in for a forward approach). It must stay empty — chairs
  included — and be reachable from an exit on a 36-in accessible route (ADA 402). Not checked: the
  height of the screen or controls (ADA 308: 15–48 in above the floor).
- **Should be visible** (a TV, a display, a sign): a viewing area in front, 15 ft and ±35° by
  default, stopped by walls. Tall items in it are noted; it is not scored.

The library's **Front desk, displays & signage** category has a floor-standing sign-in kiosk, a
wall-mounted sign-in tablet and a 65-in TV with these set (placeholder values).

## Activity zones

An activity zone is drawn **around the item** (its footprint grown by N ft on every side; 0 = the
item itself), or as a rectangle or radius like the other zones. Each one has:

- **People inside**: how many people use it at once (counted when a kickback path reaches it).
- **Fenced**: a physical fence or cage. A fenced zone blocks walking, ADA routes and egress at all
  times, in use or not. An unfenced one may be crossed in an emergency, so egress ignores it.

It is **in use** when its element is marked Active use (or in worst-case mode). Nothing may ever
stand in it; while in use, walking routes go around it.

## Which zones count

**Simulation settings › Operator zones count**:

- **Machines in active use** (default): the machines marked Active use, in the Elements list
  (the person icon) or in an element's panel in Edit plan.
- **Every machine (worst case)**: everyone working at once.

Maintenance zones and table / shelf usable zones always count. When an operator zone counts,
the ADA and egress heatmaps also treat it as occupied floor. Noise is unchanged.

## The checks

| Check | Fails / asks to check when |
|---|---|
| **Operators have room to stand** | FAIL: another machine, table or shelf, or a wall, is in an operator zone (chairs don't count; a benchtop machine and the table it sits on don't count against each other). |
| **No shared operator space** | Two machines' operator zones overlap, i.e. two people in one spot. FAIL when either machine is risk 3 or higher (two lathes back to back with the operators in the middle), otherwise CHECK. A machine's operator zone in a table's usable zone is a CHECK. |
| **Kickback paths clear of people** | CHECK for every operator zone or table usable zone inside another machine's kickback or material path (each is a person exposed). |
| **Maintenance zones clear** | CHECK: something, or a wall, is in a maintenance zone, so the machine can't be serviced without moving it. |
| **Tables and shelves accessible** | A goal: the share of each usable zone that is free. Chairs and walls are allowed there but walls lower the share; another machine standing in it is flagged. CHECK below 80 %. |
| **Nothing through a wall** | FAIL: a machine, table, shelf or mat is drawn partly inside a wall (more than 1 ft²), so it can't stand where it is shown. Wall-mounted safety items (extinguishers, eyewash) are left out. Fix it in Edit plan with Drawing › Snap items to walls. |
| **Kiosks accessible** | FAIL: something (a chair too) stands in a kiosk's approach space, it faces a wall, or there is no 36-in route to it from an exit door. |
| **Displays in view** | Not scored: a note when tall items (machines, shelves, cabinets) take more than 8 % of the area in front of a TV or sign. Tables, carts, chairs, mats and benchtop items don't block it. |
| **Arc light screened** | CHECK: an arc welder or plasma cutter in use with someone (an operator, people at a table, an activity zone) within 20 ft and nothing between them and the arc (ANSI Z49.1 §4.3). A wall or a **welding curtain** (Edit plan wall type) screens it. |
| **Water: drains and leaks** | CHECK: a machine that needs a floor drain (waterjets) has none within 15 ft; or electronics / screens stand inside a wet machine's leak reach (3 ft + 3 ft per leak level 1–4). Place a **Floor drain** from the library (Front desk, displays & utilities). |
| **Activity zones clear** | FAIL: a machine, table, shelf or cabinet stands in an activity zone, in use or not (chairs and walkable items don't count). CHECK: a wall runs through it. |
| **No through traffic in activity zones** | While a zone is in use, it is closed to walking: CHECK for every machine or table that can then only be reached from the exits through it, or only by a detour over 15 ft (and 1.5× the walk). Fenced zones are always closed and are reported by the code checks (floor with no path to an exit). |

While in use, an activity zone also counts as people in two of the checks above: another machine's
operator zone inside it is **shared operator space** (FAIL next to a risk 3+ machine), and a
kickback or material path into it exposes **everyone inside** (its People count).

Chairs never block an operator zone or a table's usable zone in these checks (a kiosk's approach
space is the exception). In the walking, ADA and egress grids a chair at a table takes no floor
while tucked and a 1–2 ft seat zone in use; a loose chair blocks where it stands. See
[Chairs](PROJECTS_AND_EQUIPMENT.md#chairs).

Overlaps are measured on a 3-in grid; less than 1 ft² is ignored. Each conflict is an Issue with
a suggested fix. The **Work zones** bar is scored like the code bars (pass 5, check 3.5, fail 1–3;
half the average, half the worst), and a FAIL fails the layout. The bar is left out when nothing
on the plan has work zones.

## Library placeholders

The standard library's items carry **placeholder** zones: rough guesses by machine type,
marked `footprint.placeholder` in the asset files and shown as "placeholder values" in an
item's panel. Examples: 3 ft operator zone in front of floor machines, 2 ft in front of
benchtop ones, 2 ft maintenance behind lathes, kickback toward the operator on table saws,
router tables, jointers and planers, outfeed space behind table saws and planers, 3 ft kept
clear in front of eyewash stations, showers and extinguishers. Edit them in the app (Edit plan ›
Library › Edit) or in the files; `node tools/seed_asset_zones.mjs` only fills assets that have
no footprint yet. Items already in a project get the library's zones when they have none.

The library's three mats are placeholders too: an anti-fatigue mat (3 × 5 ft), a VR / AR play mat
(4 × 4 ft, activity zone 3 ft around it for 1 person) and an interlocking foam floor (6 × 6 ft,
activity zone = the mat, 4 people). Set the sizes, distances and people to what you use.
