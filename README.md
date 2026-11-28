# Forreca

Forreca is a single-player trick-taking game with a 3D table and one to six bots. Choose English or Brazilian Portuguese, the number of opponents, and their difficulty on the setup screen. The match lives in browser memory. Refreshing returns to setup and clears the match.

## Run locally

Use Node.js 22.12 or later and npm.

```bash
./run.sh
```

Open the URL shown by Vite.

## Deploy

In Vercel, import the Git repository, keep **Root Directory** at the repository root (`.`), and select **Deploy**. The checked-in configuration installs the locked dependencies, builds the frontend, and publishes `frontend/dist`. The game needs no environment variables. [Project configuration](./vercel.json) · [Vercel build settings](https://vercel.com/docs/builds/configure-a-build)

For another static host, build from the repository root with the commands below. Set `frontend/dist` as the publish directory.

```sh
npm --prefix frontend ci --include=dev
npm --prefix frontend run build
```

Keep the generated directory structure when uploading. The bundle includes the character models, room textures and fonts. Game state and bot decisions live in the browser.

## Play

- Bid how many tricks you expect to win. Type a number and repeat it or press Enter to confirm. You can confirm during the deal or another player’s bid. The game registers your prepared bid automatically on your turn.
- During a trick, click a card or press its number (1–7). Repeat the click or number, or press Enter, to confirm. On your turn the card lands face up. A card prepared early waits face down and turns over automatically on your turn. If the opening suit requires another card, the prepared card returns to your hand.
- Drag to look around and scroll to magnify the center of the view. Click a board or press **M** for the controls on the left wall, **T** for the TV, **C** for the card counter above the fireplace, or **P** for the scoreboard below it. Press **Esc** to face the table again. Drag cards over each other or use **Reorder** to move them.
- Click an upright played card to inspect it, or use **Game controls → View played cards**.
- Use **Game controls → Table pace** to set animation speed and delays. Use **Scoreboard → Stage history** to review completed stages.
- The TV displays the next action, the hand size and every bid. Use **Tune TV** to switch between the table broadcast and the color bars.

## House rules

- The standard 52-card deck ranks 2 through ace, with ace above king. Diamonds are always trump.
- Follow the opening suit when possible. If you have none, play any card. The highest diamond wins, or the highest card of the opening suit if no diamond was played.
- The dealer distributes counterclockwise, starting with the player to their right, who bids and leads first. Each trick winner leads the next trick. The deal passes one seat to the right each stage.
- The 13 stages deal **1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1** cards per player. Each player bids from zero to their starting hand size.
- An exact bid scores **10 + bid**. A missed bid scores **−bid**. The highest total after stage 13 wins, with shared wins on ties.

The automatic card counter marks your cards and the publicly played cards in the current stage. Clicking a card switches to manual mode and toggles its mark. The percentage is the share of unknown cards that are currently in opponents’ hands. The next stage resets the counter to automatic.
