<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="app/brand/logo-full-dark.svg">
  <img src="app/brand/logo-full.svg" alt="SPACE: Spatial Planning Analyzer Configuration Engine" height="150">
</picture>

### Know your space. Test the next one.

Plan a makerspace, check the layout for safety and accessibility,<br>and compare the next version before you move a single machine.

**[Open SPACE →](https://raha2019.github.io/SPACE/app/)**

[What it does](#what-it-does) · [Standard library](standard-library) · [Contribute](.github/CONTRIBUTING.md)

</div>

![A two-room makerspace in SPACE, with the equipment list on the left and the layout score on the right](app/docs/images/layout.jpg)

## What it does

- **Draw your space.** Walls, rooms, doors and windows to scale, over a floor-plan image if you have one.
- **Place real equipment.** Pick from 166 library items (and growing), or add your own.
- **Check the layout.** Exits, accessibility, fire, noise, fumes and work zones, each with what it found and how to fix it.
- **Test the next one.** Keep several layouts of the same space and compare their scores.
- **Replay a day.** Use sign-in data to see how busy the space gets, hour by hour.
- **Keep one list.** Every asset, across every room and project.
- **Share it.** Export a PDF report, the asset list, or the whole project as one file.

| See where the noise goes | Start from real machines |
|---|---|
| ![Noise heatmap: loud around the table saw, quieter in the room next door](app/docs/images/noise.jpg) | ![The standard library, listing machines with their size and version](app/docs/images/library.jpg) |

> [!IMPORTANT]
> SPACE gives recommendations, not approvals. Its results are estimates, and some library values are
> first guesses. Read the [disclaimer](app/docs/DISCLAIMER.md) before you build, buy or move anything.

## Use it

**Open <https://raha2019.github.io/SPACE/app/>** in your browser. There is nothing to install and no account,
and your projects stay in that browser. Export a project to back it up or move it to another computer.

## What's in this repository

| Folder | What it holds |
|---|---|
| [`app/`](app) | The software, its tests and its [documentation](app/docs) |
| [`standard-library/`](standard-library) | The shared list of machines, furniture and safety items |

## Contribute

**Add your machines.** Items and corrections from any makerspace are welcome, and you don't need to
write code: see [Contributing](.github/CONTRIBUTING.md).

**Work on the app.** Start with the [architecture](app/docs/ARCHITECTURE.md). To run your own copy,
install [Python 3](https://www.python.org/downloads/), download or clone this repository, and in that
folder run:

```sh
python app/serve.py
```

Then open <http://127.0.0.1:8123>. To run the tests, install [Node.js](https://nodejs.org), then:

```sh
cd app
npm install
npm test         # unit and library tests
npm run smoke    # the whole app in Microsoft Edge
```

## License

Copyright © 2026 Rahul Gupta.

| Part | License | In short |
|---|---|---|
| The software | [GNU AGPL-3.0](LICENSE) | Use, change and share it, including commercially. If you share a changed version, or let people use one over a network, offer them its source code under the same license. |
| The [standard library](standard-library) data | [CC BY 4.0](standard-library/LICENSE.md) | Use it for anything, with credit. |

The software comes with no warranty. The table is a summary; the license texts are what apply.
