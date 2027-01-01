# Traffic datasets (sign-in / sign-out logs) — format guide

SPACE can replay how a space is used over time. A **traffic dataset** is a sign-in /
sign-out log: one row per session, saying who used which tool, from when to when. You can
keep several datasets (a normal weekday, a quiet Saturday, a build night, finals week…)
and switch between them.

- **Traffic manager.** On the main page, switch the plan to **Traffic** and press
  **Manage datasets…**. There you can import datasets (several files at once), rename
  them, download them again as CSV, delete them, and choose the one in use.
- **Playback.** The **Dataset** menu in the Traffic toolbar picks the dataset to play back.
  The player steps through it, showing where people work, which machines run, and how
  loud it gets at each point in the day.
- **Expected traffic.** The dataset in use is also the score's *Expected traffic*
  (Simulation settings shows the same choice); see *Traffic level and the score* below.

## CSV format

One header row, then one row per session. Column order doesn't matter, and extra columns
are ignored.

| Column     | Required | Meaning                                              | Also accepted as                     |
|------------|----------|------------------------------------------------------|--------------------------------------|
| `person`   | yes      | Who signed in (any name or member ID)                | `name`, `user`, `member`, `who`      |
| `tool`     | yes      | The tool / station they signed in to                 | `machine`, `equipment`, `station`    |
| `sign_in`  | yes      | When they started                                    | `check_in`, `start`, `in`, `time_in` |
| `sign_out` | yes*     | When they finished (*may be blank — see below)       | `check_out`, `end`, `out`, `time_out`|
| `date`     | no       | The day, if `sign_in` / `sign_out` are times only    | `day`                                |

```csv
person,tool,sign_in,sign_out
Bob,Miter Saw,2026-09-14 07:00,2026-09-14 08:00
Jimmy,Wood CNC,2026-09-14 07:30,2026-09-14 12:00
```

The same log with a separate date column:

```csv
date,person,tool,sign_in,sign_out
2026-09-14,Bob,Miter Saw,7:00 AM,8:00 AM
2026-09-14,Jimmy,Wood CNC,7:30 AM,12:00 PM
```

Commas, semicolons or tabs all work as separators; values with commas go in double quotes.

### Accepted date / time formats

- `2026-09-14 07:00`, `2026-09-14T07:00`, `2026-09-14T07:00:00`
- `9/14/2026 7:00 AM`, `9/14/26 19:30`
- A bare time (`7:00 AM`, `19:30`) only when the row has a `date`.

Times are **wall-clock times**. Time-zone suffixes (`Z`, `-04:00`) are ignored, so a log
exported from a sign-in system in local time plays back as written.

## JSON format

```json
{
  "kind": "space-usage-log",
  "version": 1,
  "name": "Fall week 3",
  "sessions": [
    { "person": "Bob",   "tool": "Miter Saw", "signIn": "2026-09-14T07:00", "signOut": "2026-09-14T08:00" },
    { "person": "Jimmy", "tool": "Wood CNC",  "signIn": "2026-09-14T07:30", "signOut": "2026-09-14T12:00" }
  ]
}
```

`sign_in` / `sign_out` (or `in` / `out`) are also accepted as key names. A bare array of
sessions also works.

## How SPACE interprets the log

1. **Sessions.** Each row is one person at one tool from `sign_in` up to (not including)
   `sign_out`. One person can have several rows; several people can share one tool.
2. **Matching tools.** The `tool` value is matched to an element on the plan by, in order:
   its id, its name, its short name. Matching ignores letter case and extra spaces.
   - Rows whose tool isn't on the plan are **skipped**. They are listed under *Results*,
     so you can rename the element or fix the log.
   - Rows for an element that is excluded from the plan (its eye toggle is off) are also
     skipped and listed.
3. **Missing sign-out.** A blank `sign_out` means "still signed in". The session runs
   until the latest time in the log, or for at least one hour, and *Results* says how many
   sessions this applies to.
4. **Rejected rows.** A row is skipped at import, and reported with its line number, when:
   - a time can't be read;
   - `sign_out` isn't after `sign_in`;
   - `person` or `tool` is empty.
5. **Time steps.** The log is cut into steps of 5, 15, 30 or 60 minutes (the menu on the
   player). A session counts in a step **in proportion to how much of the step it
   covers**. For example, someone there for 5 minutes of a 15-minute step counts as ⅓ of
   a person. Very long logs automatically get a larger step (at most 2,400 steps).
6. **Heatmap layers.** The player has three layers:
   - **People.** Each person is drawn at their tool's position, spread over about 3 ft
     (a Gaussian) and kept inside the room the tool is in. Colours go from *passing* (a short visit) through *1 person* to *2+
     people* working at the same spot.
   - **Noise.** Each tool in use during the step is switched **on**, using its operating
     dBA. Sound spreads with the same model as the Noise simulation: inverse-square loss,
     plus wall and door losses. A tool used for part of a step counts for that part of
     the step's energy. Places quieter than 55 dBA stay clear.
   - **Total use.** Person-hours accumulated from the start of the log to the end of the
     current step, scaled to the busiest spot over the whole log. The final step shows
     where the space is used most overall.
7. **Room scope.** The playback follows *Simulation settings › Analyze rooms*, like the
   other simulations.

*Results* shows, for the current step: who is at which tool, how many people are in the
space and (on the Noise layer) the loudest point. It also gives totals for the whole log:
sessions, people, person-hours, the busiest moment and the most-used tools. The bar chart
under the timeline shows people in the space over time; click it to jump.

## Traffic level and the score

The dataset in use sets the congestion assumption of the score. SPACE takes the dataset's
**busiest moment** (most people in the space at once, in 15-minute steps) and compares it
with the number of **workstations** on the plan. Workstations are the tools; safety items,
corridors and structure don't count.

| Busiest moment ÷ workstations | Traffic level | Effect on the score |
|---|---|---|
| under 30 % | light  | congestion eases slightly |
| 30 – 70 %  | normal | no change |
| 70 % and up | heavy | congestion penalty |

With no dataset chosen, the score assumes normal traffic. The level appears in
*Simulation settings › Expected traffic*, in the Traffic manager, and in the summary under
the score.

Datasets are saved with the app and included in **Export Project** (all of them, plus the
one in use). Importing a dataset with the same name as an existing one replaces it.

## Demo

`testcase/traffic-demo/` has a two-room shop (`traffic-demo.project.json`) and three
datasets:

- `signins-demo.csv`: a weekday (normal traffic). Bob is at the Miter Saw 7:00–8:00 AM
  and Jimmy at the Wood CNC 7:30 AM–12:00 PM, there's an evening rush, and one session is
  never signed out.
- `signins-saturday.csv`: a quiet Saturday (light traffic).
- `signins-build-night.csv`: a build night (heavy traffic).

To try it:

1. Import the project (**Import › 2. Project File**). It already includes all three
   datasets, with the weekday in use.
2. Switch the plan to **Traffic** and press ▶.
3. Change the **Dataset** menu to compare days. The score follows the chosen dataset's
   traffic level.
