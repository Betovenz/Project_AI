# Blue Viral Beta — Unit 1 (Project_AI)

Vertical 9:16 Career Story generation workspace:

1. Create or select a primary character and store its Character ID.
2. Generate 8-second-per-scene storyboards from the same character.
3. Queue story snapshots for Google Flow or Grok generation.

## Local Development

```bash
npm install
npm run db:migrate:local
npm run dev
npm run dev:bridge
```

For production preview:

```bash
npm run build
npm start
```

Open `http://localhost:3000` and load the unpacked Chrome extension from `extension/`. The extension bridge listens strictly on loopback `127.0.0.1` across ports `8787–8797`.
