# Scorpion ESC log viewer

Browser app for reading Scorpion Tribunus III ESC CSV logs. Everything runs client-side: files are parsed in the browser and never uploaded.

- Drop one or more `.csv` logs in. Each file becomes a tree of **flights**, split on `ESC RESET` rows (power cycles), capacity (Ah) resets, time going backwards, or gaps over 60 s.
- Tick flights to compare them (time-aligned to flight start); click one to view it alone.
- Toggle channels on/off with the chips. **Stacked** gives one synced panel per channel, **Overlay** puts them on one chart, each scaled to its own range.
- Wheel = zoom, drag = pan, double-click = reset. The crosshair reads values on every panel.
- "Trim idle" crops each flight to the motor-running window (throttle > 5 %) plus 10 s.

## Develop

```
npm install
npm run dev      # http://localhost:5173
npm test         # parser tests (uses .example_log/log.csv if present)
npm run build    # static site in dist/
```

## Deploy (esc.benhooper.com)

It is a fully static site, so any static host works. For Cloudflare Pages: build command `npm run build`, output directory `dist`, then add `esc.benhooper.com` as a custom domain.
