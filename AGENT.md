# Agent instructions

## Versioning

The version shown in the game footer is the short Git commit hash. It is generated into `version.json`, which is intentionally ignored and should not be committed.

After committing changes, generate the version file before previewing or deploying the static site:

```bash
node scripts/write-version.mjs
python3 -m http.server 8080 --bind 0.0.0.0
```

Run `write-version.mjs` again after every new commit so the deployed site reports the commit it contains. A deployment artifact must include the generated `version.json` beside `index.html`.
