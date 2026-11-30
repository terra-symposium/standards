---
name: port
description: Assign and safely acquire Terra development ports.
metadata:
  related-files:
    - packages/hygiene/src/lib/port.ts
    - packages/hygiene/src/lib/dev.ts
skill: true
---

# Port

Use this skill when adding or changing a local development server, reviewing port collisions, or reserving a port before launching a server.

## Workflow

### Assigned ports

Keep every independently running local server on its assigned port. When changing a port, update the launcher, origin and callback allowlists, test base URLs, and developer documentation together. Search the repository for both `localhost:<port>` and `127.0.0.1:<port>` references.

| Repo / app                               |                                               Port |
| ---------------------------------------- | -------------------------------------------------: |
| Salesphere                               |                                               2000 |
| RMA Sports docs                          |                                               2010 |
| Terra Symposium Website — Astro          |                                               4321 |
| Terra Symposium Website — Docs routes    | No separate port (served by Website Astro at 4321) |
| Terra Symposium Website — Drizzle Studio |                                               4983 |
| Terra Symposium Website — Sanity Studio  |                                               3333 |
| Terra Symposium Docs                     |                                               2020 |
| Terra Symposium Styling docs             |                                               2030 |
| Terra Symposium Systems                  |                                               2040 |
| Terra Symposium Standards docs           |                                               2050 |
| Ambulance Dispatch Prototype             |                                               3000 |
| Compression docs                         |                                               3010 |
| Notes                                    |                                               3020 |
| Saibai Corpus                            |                                               3030 |
| Personal Docs                            |                                               4000 |
| Playlist Atlas                           |                                               4010 |
| Portfolio                                | 4020 (no local dev server is currently configured) |
| Strike Counter                           |                                               4030 |

The Website Docs routes share the Astro server on port 4321. Portfolio is currently a deploy-focused coordinator without a local development server. Do not create duplicate listeners solely to make either row appear independently runnable; update this table if either app later gets its own server.

### Port acquisition

Prefer the shared `hygiene-dev` launcher when the repository provides it. It accepts an explicit `--port`, adds strict-port handling, and calls the shared Quality `acquirePort()` helper before launch. Host Docs apps should pass `--port PORT` to `docs dev`; the Docs CLI reads that flag or `docs.port` from the host package manifest. `DOCS_DEV_PORT` is honored by `hygiene-dev`, not by the `docs` CLI. Astro apps should use their fixed configured port and strict handling where supported.

`acquirePort(port)` terminates processes listening on that port, then waits until it can bind. Use it only for ports owned by the local development workflow. Never use port `0` as a fixed assignment: it requests an OS-selected ephemeral port. Validate that configured ports are integers from 1 through 65535 and keep assignments unique across concurrently used services. Keep fixed development ports at or above 1024; ports below that may require elevated privileges on Unix-like systems. The contracting apps use ports 2000 and 2010.

### Change procedure

1. Confirm the app has an independent local server. Use its listed port. For a new app, select an unassigned port at or above 1024, check it across all Desktop repositories, and add its owner to the table in this skill.
2. Identify any current listener and its owner before running `hygiene-dev`, because its acquisition step can terminate that listener. If it belongs to another app, do not terminate it: use the target app's assigned port if free, or reassign one app to a checked unique port and update this table. If the listener's owner is unknown, stop acquisition until ownership is established. Update the Docs command in `config/package.json` and enable strict handling so unowned collisions fail clearly. Standards Docs runs on port 2050.
3. Update local origins, OAuth callback examples, browser-test base URLs, and docs that name the port.
4. Search tracked source and docs across all Desktop repositories for old and new ports, including `localhost`, `127.0.0.1`, redirects, and configured origins.
5. Start the affected server without displacing another app. Confirm the actual bound port, strict collision failure, and a healthy intended URL. Check dependent browser tests or callback paths when changed.
6. Review only the intended port changes before committing.


## Verification

Confirm the intended server bound to its assigned port and the intended URL responds. Verify strict-port collision handling with a controlled server on a safe test port; do not use `hygiene-dev` for this check because its port-acquisition step may terminate an existing listener before strict mode runs. Recheck all updated origins, callbacks, and browser-test base URLs.
