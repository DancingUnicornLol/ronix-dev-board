# Ronix Dev Board

The build queue for the Ronix Hub developers: the Roblox games Draig wants scripts for, most played first.

## How to use it

1. Pick a game. The most played ones are at the top.
2. Tap **What to build** and tick a feature once it works in game. The game moves to **Working** by itself.
3. Set it to **Testing** when every feature works, and send the script to Draig. He sets it to **Finished**.

Every script: Ronix Rayfield UI, works on mobile and PC, settings save, no other hub names in it.

Ticking asks for your name once and the team code from Draig. Anyone with the link can view.

## Why these features

Every feature on a game was checked against the public scripts that already exist for that game, so each one is
already proven possible. Games with no public scripts yet are marked **Check in game first**.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.css`, `app.js` | the board |
| `config.js` | board server address and refresh timings |
| `games.json` | the games, their ids and feature lists |
| `live.json`, `history.json` | player count snapshot and 2 day trend, written by the Action |
| `update_live.py` | the script the Action runs |
| `.github/workflows/live.yml` | the Action, every 30 minutes |
