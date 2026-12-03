# Tri-Stat dX for Foundry VTT

A free, fan-made game system for [Foundry Virtual Tabletop](https://foundryvtt.com) that plays the **Tri-Stat dX** rules.

You need the [Tri-Stat dX core rules](https://www.drivethrurpg.com/en/product/368/tri-stat-dx-core-system-role-playing-game-goo-18-001) to play.

Requires Foundry VTT version 14.

## Installing

In Foundry's setup screen, open **Game Systems → Install System**, paste this manifest URL into the **Manifest URL** box and click **Install**:

```
https://github.com/TheForgewright/Tristat_dX_Foundry_VTT/releases/latest/download/system.json
```

To install a particular version, download `tristat-dx-v<version>.zip` from the [Releases](../../releases) page and unzip it into your Foundry `Data/systems/` folder.

### Moving worlds from 0.1.44 or earlier

Up to 0.1.44 the system's ID was `tristat`; from 0.1.45 it is `tristat-dx`, so it installs as a new system next to the old one. To move a world across:

1. Install the new system from the manifest URL above, and back up the world.
2. With Foundry stopped (or the world not running), open the world's `world.json` in `Data/worlds/<world>/` and change `"system": "tristat"` to `"system": "tristat-dx"`.
3. Open the world as the GM. The system moves the world's data and settings to the new ID once and says how many it moved.

Once every world is moved, the old `tristat` system can be uninstalled.

## Reporting bugs

Open an issue on the [Issues](../../issues) page. Please include:

- the system version (on the welcome screen) and your Foundry version,
- what you did, what you expected and what happened instead,
- any red errors from the browser console (F12).

One problem per issue makes them easier to track.

## Legal and credits

Tri-Stat System® is a registered trademark of Dyskami Publishing Company.

Tri-Stat System created and written by Mark MacKinnon. Tri-Stat System games are published by Dyskami Publishing Company.

Tri-Stat System text © 2026 Dyskami Publishing Company. All rights reserved under international law.

This is a free, fan-made system for Foundry VTT, released with Dyskami's permission. Play it with the Tri-Stat dX core rules.

Thanks to Pyro Evo, whose work was critical in bringing the compendium up to the release requirements.

- [Tri-Stat dX core rules on DriveThruRPG](https://www.drivethrurpg.com/en/product/368/tri-stat-dx-core-system-role-playing-game-goo-18-001)
- [Dyskami Publishing Company](https://dyskami.ca)

## Licence

The system's code is released under the [MIT licence](LICENSE), open for other free Tri-Stat projects.

The licence covers the code only. Tri-Stat System®, its rules and the names of its game features belong to Dyskami Publishing Company, are used here with Dyskami's permission, and are not covered by the MIT licence.
