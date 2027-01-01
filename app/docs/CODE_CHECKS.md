# Code checks — what the numbers mean and how to verify them

The heatmaps show *where* a layout is better or worse. **Code checks** turns them into
numbers you can act on. Each check is a value from your layout against a published
limit, how it was calculated, and a way to check it in the real room. Open it from the
**Code checks** card on the main page (**Open report**).

> These are model estimates against the model codes most US makerspaces fall under. The
> code edition your jurisdiction adopted, and its building official or fire marshal,
> decide what actually applies. Use the checks to find problems early, not as a permit
> review.
> See the full [disclaimer](DISCLAIMER.md): SPACE gives recommendations only.

## How the score is built from the checks

The score card on the main page uses these checks directly.

| Bar | Built from |
|---|---|
| Getting out | Getting out checks |
| Accessibility | Accessibility checks |
| Fire & first aid | Fire extinguisher and Eyewash checks |
| Noise exposure | Noise checks |
| Fumes & ventilation | Fumes & ventilation checks |
| Room to work & traffic | *Layout preference, measured in feet.* Share of the floor covered by machines (25% is roomy, 60% is packed), gaps under 36 in between machines, and the expected-traffic dataset. |
| Layout safety | *Layout preference, measured in feet.* Overlapping footprints, kickback zones reaching other tools, high-risk tools within 5 ft of quiet work, and risky tools with no PPE listed. |

- **Code-check bars.** Each row scores 5 if it passes and 3.5 if it needs checking. A
  failing row scores 1–3, depending on the share of items that pass (for example 17 of
  25 tools reachable). The bar is half the average row and half the worst row, so one
  failure can't hide behind passing rows. A group with nothing to check (no fume
  sources, no scale) shows **n/a** and is left out of the score.
- **Score.** The weighted average of the bars, mapped from 1–5 to 20–100. Layout-rule
  issues such as overlapping footprints or blocked doors then cost 12 / 4 / 1 points
  each (critical / warning / notice).
- **PASS / CHECK / FAIL.** **FAIL** if any code check fails or there is a critical
  layout issue; the score is then capped at 59. **CHECK** if anything needs checking.
  Otherwise **PASS**.
- **Issues list.** Failed and to-check code checks are listed there with a suggested
  fix.
- **Simulation cards.** Each heatmap's result card shows the same rows as this report.

## How the layout is measured

- **Floor grid.** A ~3 in grid over the rooms (coarser on very large plans, shown in the
  report). Walls, machines and safety items block the cells under their footprints, using
  the same shapes as the heatmaps.
- **Clearance.** An exact Euclidean distance transform gives, for every point, the
  distance to the nearest wall or machine: the half-width of the gap you're standing in.
- **Walking distance.** Shortest path on the grid in 8 directions, with no cutting
  corners past machines, so it stays within ~8% of the true path. People walk only through
  gaps at least **28 in** wide (OSHA 1910.36(g)(2)); wheelchair routes need **36 in**
  (ADA §403.5.1). Doors pass at their own width, which is checked separately.
- **Noise.** The noise heatmap's own model. Each machine's level at 1 m falls off by
  inverse-square (−6 dB per doubling of distance). Each wall crossed costs 0.5 × its STC.
  Each machine runs its *usage share* of the time.

## The checks

| Group | Check | Limit | Source |
|---|---|---|---|
| Getting out | Longest walk to an exit | 200 ft (300 ft sprinklered) | IBC 2021 Table 1017.2 (B) |
| | Floor with no 28-in path to an exit | 0 | OSHA 1910.36(g)(2) |
| | Occupant load | each room's floor ÷ its use's ft² per person (default shop, 50 net); the egress heatmap uses the same number | IBC Table 1004.5 |
| | Number of exits | 1 up to 49 people, 2 up to 500 | IBC §1006.2.1, §1006.3.2 |
| | Exit capacity | door width ÷ 0.2 in per person ≥ load | IBC §1005.3.2 |
| | Common path (one exit) | 75 ft (100 sprinklered) | IBC Table 1006.2.1 |
| | Distance between exits | ≥ ½ the diagonal (⅓ sprinklered) | IBC §1007.1.1 |
| | Time to walk out | compare with a drill | SFPE hydraulic model |
| Accessibility | Tools reachable on a 36-in route, with a 30 × 48 in space beside them | all | ADA §403.5.1, §305.3 |
| | 60-in turning circle in each room | all | ADA §304.3.1 |
| | Door clear width | ≥ 32 in | ADA §404.2.3, IBC §1010.1.1 |
| Fire | Longest walk to a Class A extinguisher (ABC, water, foam, water mist) | 75 ft | NFPA 10 Table 6.2.1.1 |
| | Each item's fire classes (its 🔥 label) to an extinguisher rated for that class | A 75 ft · B 50 ft · C on the item's A / B pattern · D 75 ft · K 30 ft | NFPA 10 Tables 6.2.1.1, 6.3.1.1, §6.4–6.6 |
| | Class A extinguishers for the floor area | 6,000 ft² per 4-A unit | NFPA 10 Table 6.2.1.1 |
| | A flammables cabinet when a machine uses flammable liquids (Class B: IPA, solvents) | ≥ 1 | OSHA 1910.106(d)(3) |
| | Combustible storage (furniture storing combustible stock or flammable liquids) away from hot work (welding, cutting, plasma, grinding) | 35 ft | OSHA 1910.252(a)(2)(vii); NFPA 51B |
| Eyewash | Chemical stations to an eyewash | 55 ft (~10 s) | ANSI/ISEA Z358.1 §4.5.2, App. B5 |
| Noise | Hearing-protection zone | — (mark it) | OSHA 1910.95(i) |
| | Floor ≥ 85 dBA averaged over a shift | 0 at benches | OSHA 1910.95(c) |
| | Workstation daily dose | OSHA TWA < 85 / 90 dBA; NIOSH dose < 100% | OSHA 1910.95; NIOSH REL |
| | Quiet stations where you must raise your voice | 0 | ISO 9921 vocal effort |
| Fumes | Fume sources with local exhaust in reach | all | ACGIH Industrial Ventilation |
| | Outdoor air | 10 cfm/person + 0.18 cfm/ft² | ASHRAE 62.1 Table 6-1 |
| | General exhaust | 0.5 cfm/ft² | ASHRAE 62.1 Table 6-4 |

## The math

**Noise dose at a workstation.** For a shift of *H* hours, with machine *j* at level
*Lⱼ* at the station and running a fraction *pⱼ* of the time:

- Shift-average level: `Leq = 10·log10( Σ pⱼ·10^(Lⱼ/10) )`.
- NIOSH (3-dB exchange): `dose = 100 · (H/8) · 10^((Leq − 85)/10)`. 100% is the daily limit.
- OSHA (5-dB exchange, 80-dBA threshold, 1910.95 App. A): `D = 100 · Σ_states P(state) · H / T(L)`,
  with `T(L) = 8 / 2^((L − 90)/5)` hours. The sum runs exactly over the on/off states of
  the 12 loudest machines. `TWA = 16.61·log10(D/100) + 90`. 85 dBA is the action level
  (hearing conservation program); 90 dBA is the PEL.
- **Speech:** the background from the other machines against ISO 9921 vocal effort at 1 m
  (normal 60, raised 66, loud 72, shouting 78 dBA), allowing 5 dB of speech over noise.

**Time to walk out.** `t = L/v + N/F`. Here *L* is the longest walk, *v* = 3.9 ft/s, *N* is
the occupant load, and *F* = Σ 0.40 people/s per ft of door width less 6 in at each jamb.
This is movement only. Noticing the alarm and stopping work usually adds 30–120 s.

**Fume capture (DallaValle).** A hood or arm draws `Q = V·(10x² + A)`. To hold the
100 fpm needed for soldering or welding fume, a 400 cfm arm with a 6-in inlet reaches only
x ≈ 0.7 ft. That's why the check asks whether the device's reach (arm length) can put
the inlet over the work, not whether it is "nearby". A hood or extractor switched off in its
panel (Running) captures nothing.

**Fire classes.** Each machine carries the fire classes it can start (A ordinary
combustibles, B flammable liquids, C energized electrical, D combustible metals, K cooking
oil), and each extinguisher the classes on its label. Every class of every item needs a
rated extinguisher within its NFPA 10 walking distance; one ABC unit covers A, B and C, a
CO₂ or clean-agent unit only B and C, and metal fires need a Class D unit (sand counts as a
stopgap). The Checks in Edit plan (the inspector with nothing selected) use the same rules, measured in a straight line.

## Checking the model against the real room

- **Noise.** Run one machine doing normal work. Measure at a station with an A-weighted
  meter (Type 2, or a phone app with a calibrated external microphone, slow response) and
  enter it in the report. The report shows model vs meter for each reading, the average
  difference and the RMS error.
  - **Within ±3 dB:** the model matches your room.
  - **Meter consistently higher far from the machine:** the room is reverberant. The
    model treats sound as if the room were open air, so treat its levels as a floor.
  - **Off right at the machine:** that machine's noise level needs updating.

  For compliance, use a personal dosimeter for a full shift.
- **Egress.** Walk the longest route with a measuring wheel. Time a drill from the first
  person moving to the last person out, and enter it under *Assumptions*.
- **Accessibility.** Tape-measure the narrowest gap on the way to each tool. A walkthrough
  with a wheelchair user is the best check.
- **Extinguishers / eyewash.** Walk them with a measuring wheel. For the eyewash, the walk
  should take under 10 s.
- **Fume capture.** Use a smoke tube at the work point: the smoke should go straight into
  the inlet. Measure hood face velocity with an anemometer.
- **Ventilation.** Your HVAC test-and-balance report lists outdoor air. Enter it under
  *Assumptions*.

## Sources

Every link was opened and checked on 2026-11-29. The report links each check to its
section; IBC and ADA links jump to the section itself.

| Source | Used for | Access |
|---|---|---|
| [International Building Code 2021, Ch. 10 Means of Egress](https://codes.iccsafe.org/content/IBC2021P1/chapter-10-means-of-egress) (ICC) | Tables 1004.5, 1006.2.1, 1017.2; §§1005.3.2, 1006.3.2, 1007.1.1, 1010.1.1 | Free online |
| [29 CFR 1910.36](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36) (OSHA) | (g)(2) exit access ≥ 28 in | Free |
| [2010 ADA Standards for Accessible Design](https://www.ada.gov/law-and-regs/design-standards/2010-stds/) (DOJ) | §§304.3, 305.3, 403.5.1, 404.2.3 | Free |
| [NFPA 10, Portable Fire Extinguishers, 2022](https://www.nfpa.org/codes-and-standards/nfpa-10-standard-development/10) | Tables 6.2.1.1, 6.3.1.1 | Free read-only with an NFPA account (2026 edition now current) |
| [ANSI/ISEA Z358.1-2014 (R2020)](https://safetyequipment.org/worker_protections/emergency-eyewash-shower/) | §4.5.2, App. B5 (10 s ≈ 55 ft) | Paid |
| [29 CFR 1910.151](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.151) (OSHA) | (c) eyewash where corrosives are used | Free |
| [29 CFR 1910.95](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.95) and [Appendix A](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.95AppA) (OSHA) | 90 dBA PEL, 85 dBA action level, dose / TWA formulas | Free |
| [NIOSH Criteria Document 98-126](https://www.cdc.gov/niosh/publications/numbered/98-126.html) | 85 dBA REL, 3-dB exchange | Free |
| [ISO 9921:2003](https://webstore.ansi.org/standards/iso/iso99212003) | Vocal effort levels at 1 m | Paid |
| [SFPE Handbook, 5th ed., ch. 59](https://link.springer.com/chapter/10.1007/978-1-4939-2565-0_59) | Hydraulic model: walking speed, door flow | Paid (abstract free) |
| [ACGIH Industrial Ventilation, 31st ed.](https://www.acgih.org/ventilation/) | DallaValle capture velocity | Paid |
| [29 CFR 1910.94](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.94), [1910.252](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.252) (OSHA) | Local exhaust for welding / abrasive work; (a)(2)(vii) fire watch when combustibles are within 35 ft of hot work | Free |
| [ANSI/ASSP Z9.5-2022](https://webstore.ansi.org/standards/asse/ansiasspz92022) | Hood face velocity | Paid |
| [ANSI/ASHRAE 62.1-2022](https://www.ashrae.org/technical-resources/standards-and-guidelines/read-only-versions-of-ashrae-standards) | Tables 6-1, 6-4 | Free read-only with an ASHRAE account (62.1-2025 now current) |

## Maximum occupancy

Each drawn room shows its maximum occupancy on the plan (under its area), in Edit plan's room
panel and on the Equipment page: the room's floor area ÷ the occupant load factor for its use
(IBC Table 1004.5), rounded down.

| Use | ft² per person |
|---|---|
| Shop / vocational room (default) | 50 net |
| Classroom / training (an XR or class room) | 20 net |
| Assembly: tables and chairs | 15 net |
| Assembly: chairs only (not fixed) | 7 net |
| Assembly: standing space | 5 net |
| Exercise room | 50 gross |
| Industrial | 100 gross |
| Business / office | 150 gross |
| Storage / mechanical | 300 gross |

Source: [IBC 2021 §1004.5, Table 1004.5](https://codes.iccsafe.org/content/IBC2021P1/chapter-10-means-of-egress)
(factors cross-checked with [idighardware's IBC occupant load estimator](https://idighardware.com/ibc-occupant-load-estimator)).
The room panel shows the math, e.g. 560 sq ft ÷ 50 net ft² = 11.2 → 11 people. The area is measured
to the wall centrelines, a little more than the clear floor.

Set the project's use in the Code checks report (Assumptions › Rooms are used as), and a room's
own use in Edit plan › the room's panel. The egress checks add up each room's occupant load
(rounded up) to size the exits. The posted occupancy is set by your fire marshal, who may use
a different factor.
