# Word Hunt

A mobile-first, browser-based word hunt game. Trace a path through a 4×4 board to find as many words as possible before the 80-second timer ends.

## Play

- Connect neighboring tiles by swiping horizontally, vertically, or diagonally.
- A tile may only appear once in a submitted word.
- Words must be at least three letters long.
- Every submitted word is validated against the bundled English Scrabble word-game list.
- Longer words earn more points.
- Every generated board contains at least 128 possible words and at least one seven-letter word.
- A synchronized board is available worldwide for each two-minute UTC time slot.
- Each scheduled board can be played once per browser; if a round ends before the slot changes, the next-board button counts down until the following slot.
- Use **Share** in the end-of-game results to send your score and an exact-board challenge through the device share menu.

## Scheduled boards

Board schedules are generated ahead of time in `boards/`. All slot and week boundaries use UTC, so local time zones and daylight-saving changes do not affect board selection. The client uses the web server's HTTP date when available so players with slightly different device clocks still select the same slot. If the current week is unavailable, it tries the newest complete archived week and then the bundled emergency schedule.

Generate or refresh the current and upcoming schedules with:

```bash
node scripts/generate-board-schedules.mjs
```

The `Generate scheduled boards` GitHub Actions workflow runs this command daily, retains recent weekly archives, and commits updated schedules. Generated schedules contain 5,040 unique boards—one for every two-minute slot in a UTC week.

## Shared board links

Each generated board is shuffled and encoded into an opaque URL fragment. This keeps the letters from being readable in the link while allowing anyone with the complete URL to play the same board. Shared links work over HTTP and HTTPS. If a browser opens a board it has already completed, the saved game results are shown instead of allowing the board to be replayed.

This encoding prevents casual spoilers, but it is not intended as a security boundary: because the browser can decode the board, a determined technical user can do the same.

## Versioning

The app uses semantic versioning, with the current version stored in `package.json`. Update the major, minor, or patch number as appropriate, then generate `version.json` after committing changes and before deploying:

```bash
node scripts/write-version.mjs
```

The generated file includes the semantic version and Git commit for deployment diagnostics. Keep it beside `index.html` in the deployment artifact. See [AGENT.md](AGENT.md) for the release workflow.

## Run locally

This is a static site, but it must be served over HTTP so the game can load `dictionary.csv`.

```bash
python3 -m http.server 8080 --bind 0.0.0.0
```

Then visit [http://localhost:8080](http://localhost:8080).

To play from a phone on the same Wi-Fi network, find the computer's LAN IP and visit:

```text
http://YOUR-COMPUTER-IP:8080
```

For example: `http://192.168.1.25:8080`.

## Deploy

Upload the project folder to your preferred host. Ensure `dictionary.csv` and the generated `version.json` are deployed beside `index.html`.

## Dictionary

See [DICTIONARY.md](DICTIONARY.md) for the bundled word-list source and validation details.

## Project files

- `index.html` — page structure
- `styles.css` — responsive mobile UI
- `app.js` — game logic, scheduled-board loading, swipe input, scoring, timer, and validation
- `dictionary.csv` — local word list
- `boards/` — rolling weekly schedules and permanent emergency fallback
- `scripts/generate-board-schedules.mjs` — deterministic schedule generator
- `package.json` — semantic application version
- `scripts/write-version.mjs` — writes the semantic version and Git commit to `version.json`
- `.pi/extensions/push-version.ts` — `/push` release command with patch, minor, and major bumps
