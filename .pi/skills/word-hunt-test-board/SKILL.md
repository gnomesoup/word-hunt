---
name: word-hunt-test-board
description: Generates valid shared Word Hunt test-board URLs with low, average, high, or custom scores to beat. Use when asked for a test board, shared test link, challenge URL, new board, or score-comparison test URL for this Word Hunt project.
compatibility: Requires Node.js and the Word Hunt board schedules in the project.
---

# Word Hunt Test Board

Generate a shared challenge URL by running the bundled script from the Word Hunt repository root:

```bash
node .pi/skills/word-hunt-test-board/scripts/generate-test-board.mjs <score-level>
```

`<score-level>` may be:

- `low` — 2,000 points
- `average` — 8,000 points (default)
- `high` — 20,000 points
- Any non-negative integer for a custom target

The default test host is `http://exegol:8080`. Override it when the user supplies another host:

```bash
node .pi/skills/word-hunt-test-board/scripts/generate-test-board.mjs high --base-url http://localhost:8080
```

The script randomly selects a board from the permanent validated emergency schedule and uses the same opaque encoding as `app.js`. To reproduce a specific test board, provide its schedule index:

```bash
node .pi/skills/word-hunt-test-board/scripts/generate-test-board.mjs 5000 --index 42
```

Return the generated clickable URL and its target score to the user. Do not reveal the board letters unless requested.
