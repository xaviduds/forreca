# Forreca

Rust backend with a Three.js card table for 2–7 players, authenticated accounts, admin-only setup, bot simulation, live updates, and an automatic/manual card counter.

## Run locally

Requirements: Rust stable, Node.js 22+, and npm.

```bash
./run.sh
```

Open **http://127.0.0.1:8080**. The script builds the frontend and starts the Rust server, which serves both the API and frontend. Alternatively, follow the individual backend/frontend READMEs.

The seeded administrator is **admin**. Its generated 64-character SHA-256 login key is the `FORRECA_ADMIN_PASSWORD` value in **backend/.env**. This local file is gitignored and has owner-only permissions. It is intentionally absent from documentation, frontend bundles, and logs. The database stores an Argon2id password hash, not the login key. The admin is inserted on the first server start; restarting does not reset its password.

For friends, each person creates a regular account. The administrator can choose their accounts in **Definir jogadores**, including their own account, or choose **Simular com bots** for 1–6 opponents. Only admins may set players, start a match, or reset. Any signed-in user may watch. The table waits for each human bid and card. Bots play their own turns and the next cycle starts automatically.

Drag the room to look around from your seat. Choose **Centralizar visão** from **Mesa** to face the table again. Drag your 3D cards over each other to reorder them, or use **Reordenar**. To play a card, click it to lift it, then click again or press **Enter** on your turn. The **1–7** shortcuts still select cards from left to right. For bids, press a number in the stage's range and repeat it or press **Enter**.

Opponents hold their remaining cards facing themselves. The undealt stock sits face down in a corner after the deal. Public plays also appear as upright cards that slowly turn and bob above the felt. Click or tap one to inspect the face, or open **Mesa → Ver cartas da rodada**. The arrows browse the plays in that trick. Escape closes the close-up.

The administrator can open **Mesa → Ritmo da mesa** to set the overall speed, the waits before collecting cards and moving on to the next trick or stage, and the random wait for automatic actions. At the end of a stage the players react to whether they matched their bids.

Choose **Nutella**, **Raiz**, **Cuiudo**, **Bagual**, **Gaúcho**, or **Aleatório** when setting up a bot match. **Aleatório** draws a level for each bot at the start of each match. After the TV unlock, the admin has 30 seconds to start a match with Joana. During that window she can be added explicitly or drawn by **Aleatório**, and occupies one bot seat. If she joins, she stays for the whole match.

## House rules

- Standard 52-card deck. Ranks: 2–10, J, Q, K, A, ascending.
- Diamonds (**ouro**) are always trump, outranking every card in the other suits. Among diamonds, A is highest and 2 lowest.
- Otherwise the highest card of the opening suit wins. Other suits are discarded for determining the winner.
- If you hold the opening suit you must follow it, even when holding diamonds. Without it, play any card, including diamonds.
- Seats are numbered counterclockwise in selection order. Seat 1 shuffles and deals to seat 2 on their right first. Seat 2 bids first and leads the opening trick. Within a cycle, each trick winner leads the next trick. At the next cycle, the deal passes one seat to the right and the new dealer’s right-hand neighbor opens. Each won trick stays face up in its own packet until the cycle ends.
- Thirteen stages deal **1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1** cards per person. A stage with x cards contains x tricks.
- Each player bids 0–x before play. There is no restriction on the sum of bids.
- Exact bid: **10 + bid** points. Miss: **−bid** points. A correct zero earns 10; an incorrect zero earns 0.
- Highest total after stage 13 wins. Equal highest scores are joint winners.

## Card counter

Open **Contador de cartas** in the bottom right for four solitaire-style stacks. Automatic mode uses only your hand and publicly played cards in the current stage. Clicking a card switches to manual mode and toggles it gray at 90% scale. **Automático** restores public tracking, and a new stage resets it.

The percentage is a **uniform estimate** that an unmarked card is in an opponent’s remaining hand: remaining opposing cards divided by unknown cards. It includes the possibility that a card was not dealt, and does not infer unavailable suits from earlier plays. It is not a peek at a hidden hand or a prediction of winning the trick. Per-opponent estimates are also available in the API.

## Verification

```bash
cd backend
cargo test
cargo fmt --check
cd ../frontend
npm run build
```

Backend integration tests exercise authentication, admin/CSRF checks, seat limits, concurrent revisions, a complete 13-stage match, persistence, hand privacy, live updates, session revocation, and bot turns. Browser QA covers a seven-player bot round, stage transitions, card-counter modes, admin controls, and mobile layout.

This is a native Rust service. Internet hosting needs a long-running Rust process and persistent SQLite storage, normally behind HTTPS. See backend/README.md for configuration.
