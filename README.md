# Word Hunt

A mobile-first, browser-based word hunt game. Trace a path through a 4×4 board to find as many words as possible before the 80-second timer ends.

## Play

- Connect neighboring tiles by swiping horizontally, vertically, or diagonally.
- A tile may only appear once in a submitted word.
- Words must be at least three letters long.
- Every submitted word is validated against the bundled English Scrabble word-game list.
- Longer words earn more points.
- Every generated board contains at least 120 possible words.
- Use **Copy board link** in the end-of-game results to challenge someone with the exact same board.

## Shared board links

Each generated board is shuffled and encoded into an opaque URL fragment. This keeps the letters from being readable in the link while allowing anyone with the complete URL to play the same board. Shared links work over HTTP and HTTPS.

This encoding prevents casual spoilers, but it is not intended as a security boundary: because the browser can decode the board, a determined technical user can do the same.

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

Upload the project folder to any static host, such as Netlify Drop, GitHub Pages, or Cloudflare Pages. Ensure `dictionary.csv` is deployed beside `index.html`.

## Dictionary

See [DICTIONARY.md](DICTIONARY.md) for the bundled word-list source and validation details.

## Project files

- `index.html` — page structure
- `styles.css` — responsive mobile UI
- `app.js` — game logic, swipe input, scoring, timer, and validation
- `dictionary.csv` — local word list
