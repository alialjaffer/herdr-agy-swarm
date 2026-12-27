<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/dark.png">
    <img src="docs/logo/light.png" alt="agy-swarm for Herdr" width="660">
  </picture>
</h1>

A mod for the [Herdr](https://herdr.dev) desktop app. Its Agents panel shows what each Antigravity (`agy`) agent is running: the `/swarm` it coordinates and the subagents it started. Click any of them to read its log.

![The Agents panel, with an agent's swarm and its subagents listed under it](docs/screenshots/features/overview.webp)

*The pictures use made-up data. There are [more in the gallery](docs/screenshots/README.md).*

## Features

- Swarm workers and subagents in separate lists, each with its own icon and count. Workers have the `@name` they use on the board
- What each one is doing now, and whether it is working, waiting, stalled, failed or ended
- A swarm worker that stops on an error, such as running out of quota, moves its agent to "Needs you"
- Agents fold to one line. They open by themselves while something works, and remember when you fold or open them
- An inspector with the swarm's message board and the log of every session, where you can also message the main agent
- Agents on your other machines too (`hc machine ls`)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/features/kinds.webp" alt="Tell swarm workers from subagents"></td>
    <td width="50%"><img src="docs/screenshots/features/needs-you.webp" alt="Know when a worker stops on an error"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/features/board.webp" alt="Read the swarm's message board"></td>
    <td width="50%"><img src="docs/screenshots/features/log.webp" alt="Open the log of any session"></td>
  </tr>
</table>

## Install

Ask your coding agent:

> Add the Herdr mod from https://github.com/alialjaffer/herdr-agy-swarm

Or by hand:

1. Copy the mod:

   ```sh
   git clone https://github.com/alialjaffer/herdr-agy-swarm
   cp -R herdr-agy-swarm/mods/agy-swarm ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/agy-swarm
   ```

2. Herdr's own layouts are read-only, so work in a copy. This makes one and switches to it:

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"main-agy"}'
   ```

3. In `~/.config/herdr-app/layouts/main-agy.json`, find the block with `"id": "agents"` and set its content to:

   ```json
   "content": { "mod": "agy-swarm" }
   ```

To remove it, switch back to your old layout and delete `mods/agy-swarm` and `layouts/main-agy.json`.

If you use Herdr from several computers, install it on each one you look at. The machine the agent runs on needs nothing.

## What it reads and runs

It makes no network requests of its own and changes none of Antigravity's files.

- It reads `~/.gemini/antigravity-cli/brain` on the machine where the agent runs, every 3 seconds while something works and every 15 seconds otherwise.
- It runs `sh` with `lsof`, `ls`, `sed`, `head`, `tail` and `cat`, and Herdr's `hc get`.
- `hc send` runs only when you send a message from the inspector.

## Limits

- It works in the Herdr desktop app, not in the Herdr TUI.
- macOS and Linux. Agents running on Windows itself aren't covered.
- Antigravity doesn't document these files, so an update can break the mod. Built against `agy` 1.5.27 and Herdr 0.1.21.
- It lists the subagents the main agent started, not the ones swarm workers start.
- A custom `--gemini-dir` or `--app-data-dir` isn't followed.

## Development

`npm test` runs the tests; they need only Node. `RECIPE.md` describes the mod well enough to rebuild it.

## License

MIT, except `mods/agy-swarm/main.js`. That file is Herdr's own `agents` mod with changes, and stays under the [Apache License 2.0](LICENSE-APACHE).

This is an unofficial project, not affiliated with Google or Herdr.
