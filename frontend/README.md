# Forreca frontend

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the URL shown by Vite. Start a game by choosing a language, one to six bots, and their difficulty. A refresh clears the browser’s in-memory game and opens setup.

```sh
npm run build
npm run preview
```

The production build writes the static site to `dist/`. Run `cargo xtask dev` from the repository root to publish a local build into the versioned `public/` directory. The rules, timing, and bot strategies run in the browser. Mouse, touch, and keyboard controls work on the wall-mounted panels. Without WebGL, the browser projects those panels and the playable cards into a lightweight photographic room.

The ten character classes and photographed lounge load from bundled assets. Chairs and cards remain visible while the character models load. See [asset credits](./ASSET_CREDITS.md) for source and license information.
