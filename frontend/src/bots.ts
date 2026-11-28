import type { Seat } from './game';
import { deck, legalCards, randomInt, rankStrength, score, shuffle, strength, trickWinner } from './rules';
import { cardKey, type Card, type Game, type PlayedCard, type Suit } from './types';

type Action = number | Card;
const searchTrials = { bagual: 12, gaucho: 40, joana: 128 };

export function decideBot(game: Game, players: Seat[], seat: number, starter: number): Action {
  const player = players[seat];
  const level = player.bot_level ?? 'cuiudo';
  const lead = game.current_trick[0]?.card.suit;
  const legal = legalCards(player.hand, lead);
  const bidding = game.phase === 'bidding';
  if (level === 'nutella') return bidding ? randomInt(game.cards_per_player + 1) : legal[randomInt(legal.length)];
  if (!bidding && legal.length === 1) return legal[0];
  if (level in searchTrials) {
    const actions = bidding ? Array.from({ length: game.cards_per_player + 1 }, (_, bid) => bid) : legal;
    const result = search(game, players, seat, starter, actions, searchTrials[level as keyof typeof searchTrials], level === 'joana');
    if (result !== undefined) return result;
  }
  if (bidding) return estimateBid(player.hand, players.length);
  const needsWin = player.tricks < player.bid!;
  if (level === 'raiz') {
    const ordered = sortedCards(legal, lead);
    return needsWin ? ordered.at(-1)! : ordered[0];
  }
  return tacticalCard(legal, game.current_trick, needsWin);
}

function estimateBid(hand: Card[], seats: number): number {
  return Math.round(hand.reduce((sum, card) => sum + (card.suit === 'diamonds'
    ? .55 + rankStrength(card) / 30
    : .65 * (rankStrength(card) / 14) ** (seats - 1)), 0));
}

function sortedCards(legal: Card[], lead?: Suit): Card[] {
  const value = (card: Card) => strength(card, lead ?? card.suit);
  return [...legal].sort((a, b) => value(a) - value(b));
}

function tacticalCard(legal: Card[], table: PlayedCard[], needsWin: boolean): Card {
  const lead = table[0]?.card.suit;
  const ordered = sortedCards(legal, lead);
  if (!lead) return needsWin ? ordered.at(-1)! : ordered[0];
  const best = strength(trickWinner(table).card, lead);
  const chosen = needsWin
    ? ordered.find(card => strength(card, lead) > best)
    : ordered.reverse().find(card => strength(card, lead) < best);
  return chosen ?? ordered[0];
}

function search(game: Game, players: Seat[], seat: number, starter: number, actions: Action[], trials: number, joana: boolean): Action | undefined {
  const own = players[seat].hand;
  const known = new Set([...own, ...game.cards_seen].map(cardKey));
  const unknown = deck.filter(card => !known.has(cardKey(card)));
  const slots = players.flatMap((player, i) => i === seat ? [] : Array<number>(player.hand.length).fill(i));
  slots.sort((a, b) => players[b].voidSuits.size - players[a].voidSuits.size);
  const table = game.current_trick.map(play => ({ ...play, player_id: String(players.findIndex(player => player.id === play.player_id)) }));
  const totals = actions.map(() => 0);
  let samples = 0;
  for (let trial = 0; trial < trials; trial++) {
    const hands = sampleHands(players, seat, slots, shuffle(unknown));
    if (!hands) continue;
    samples++;
    const bids = players.map((player, i) => player.bid ?? estimateBid(hands[i], players.length));
    actions.forEach((action, i) => {
      const bidding = typeof action === 'number';
      if (bidding) bids[seat] = action;
      const tricks = rollout(hands.map(hand => [...hand]), players.map(player => player.tricks), bids,
        bidding ? starter : seat, [...table], bidding ? undefined : action);
      const points = score(bids[seat], tricks[seat]);
      totals[i] += points;
      if (joana) {
        const bestRival = Math.max(...players.flatMap((player, j) => j === seat ? [] : [player.score + score(bids[j], tricks[j])]));
        const margin = players[seat].score + points - bestRival;
        totals[i] += game.round === 13 ? 30 * (Math.sign(margin) + 1) + .05 * margin : .12 * margin;
      }
    });
  }
  if (samples) return actions[totals.reduce((best, total, i) => total >= totals[best] ? i : best, 0)];
}

function sampleHands(players: Seat[], seat: number, slots: number[], unknown: Card[]): Card[][] | undefined {
  // Match card slots using only hand sizes and suits each player has publicly failed to follow.
  const owners = Array<number>(unknown.length).fill(-1);
  function place(slot: number, visited: Set<number>): boolean {
    const voids = players[slots[slot]].voidSuits;
    const free = unknown.findIndex((card, i) => owners[i] < 0 && !visited.has(i) && !voids.has(card.suit));
    if (free >= 0) {
      owners[free] = slot;
      return true;
    }
    return unknown.some((card, i) => {
      if (visited.has(i) || voids.has(card.suit)) return false;
      visited.add(i);
      if (!place(owners[i], visited)) return false;
      owners[i] = slot;
      return true;
    });
  }
  if (!slots.every((_, i) => place(i, new Set()))) return;
  const hands = players.map((player, i) => i === seat ? player.hand : []);
  owners.forEach((slot, i) => { if (slot >= 0) hands[slots[slot]].push(unknown[i]); });
  return hands;
}

function rollout(hands: Card[][], tricks: number[], bids: number[], turn: number, table: PlayedCard[], first?: Card): number[] {
  while (hands[turn].length) {
    const hand = hands[turn];
    const card = first ?? tacticalCard(legalCards(hand, table[0]?.card.suit), table, tricks[turn] < bids[turn]);
    first = undefined;
    hand.splice(hand.indexOf(card), 1);
    table.push({ player_id: String(turn), card });
    if (table.length === hands.length) {
      turn = Number(trickWinner(table).player_id);
      tricks[turn]++;
      table = [];
    } else turn = (turn + 1) % hands.length;
  }
  return tricks;
}
