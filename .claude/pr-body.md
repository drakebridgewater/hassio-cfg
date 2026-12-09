## What changed

**Climate page: tabs and editable HVAC bands**
- Climate is now three subviews with a shared tab strip: Temperatures (`/climate`), HVAC (`/climate-hvac`) and Air quality (`/climate-aqi`).
- Temperatures: one card per floor, showing its average and spread, with a tile per room. Each tile shows the reading and a 24-hour trend, is tinted against the thermostat's current setting, and opens more-info when tapped.
- HVAC: the thermostat, pausing the schedule (`packages/hvac_pause.yaml`), and the schedule's bands.
- The HVAC Schedule's forecast bands moved out of `automations.yaml` into `configs/hvac_bands.json`.
  - `pyscript/hvac_bands.py` publishes them as `pyscript.hvac_bands` and validates every save.
  - `www/hvac-bands-card.js` lets you change a band's limit, mode and setpoints, split a band, or delete one. Nothing is written until Save.
  - Saving re-runs the automation.

**Packages and config**
- 13 new packages: battery watch, cars, drive home, help, lighting mode, lights pop-up, music, radon, receipt printer, time share, what to wear, and work and school.
- Also new: `custom_templates/lights.jinja` and `www/wear-icons.js`.
- `configuration.yaml` drops the admin dashboard, shows My Home in the sidebar and loads the wear icons.

**Dashboards**
- New pages: the tablet landing page, a TV page per room, the Echo music tab, Maintenance and Help.
- Reworked: Cleaning, Bathrooms, Music, Security and the room pages.
- New status tiles and lighting mode controls, plus the pop-ups and the templates they share.
- Retired files are no longer tracked: `dashboard_unused/` is ignored and kept on disk only.

**Other**
- Blueprint updates and a HACS update to the expander card.
- `.claude/worktrees/` is ignored.

## Why
The HVAC schedule was working as wanted, but its bands could only be changed by editing the automation's YAML. They can now be added, changed and removed from the Climate page. The rest of this PR is dashboard rebuild work that had piled up on this branch.

## Notes for review
- Needs a restart: `/local/hvac-bands-card.js?v=1` is a new resource, and YAML-mode resources only load at startup.
- The HVAC Schedule automation reads its bands from `pyscript.hvac_bands`. If pyscript isn't running, the automation won't apply any band. Its shut-down when a door or window opens still works.
- Tested live: band validation, a save round-trip that triggered the automation without touching the thermostat, all three tabs, and tile taps opening more-info.
- Not tested: phone-width layout.
- A Geoapify API key is in this public repo's history from commit `c371756` onward. It is removed from the current files, and it should be rotated.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
