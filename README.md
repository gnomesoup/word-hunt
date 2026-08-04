# Verdant Word Hunt

A mobile-first, browser-based word hunt game. Trace a path through a 4×4 board to find as many words as possible before the 90-second timer ends.

## Play

- Connect neighboring tiles by swiping horizontally, vertically, or diagonally.
- A tile may only appear once in a submitted word.
- Words must be at least three letters long.
- Every submitted word is validated against the bundled English Scrabble word-game list.
- Longer words earn more points.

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
