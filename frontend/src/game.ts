import { dealClasses } from './cast';
import { deck, legalCards, randomInt, score, shuffle, trickWinner } from './rules';
import { decideBot } from './bots';
import { cardKey, emptyGame, type BotLevel, type Card, type Game, type Pace, type Player, type Suit } from './types';

export const humanId = 'you';
export type Difficulty = Exclude<BotLevel, 'joana'> | 'random';
const regularLevels = ['nutella', 'raiz', 'cuiudo', 'bagual', 'gaucho'] as const;

export interface Seat extends Omit<Player, 'hand_count'> {
  hand: Card[];
  voidSuits: Set<Suit>;
}

export class LocalGame {
  private game = emptyGame();
  private seats: Seat[] = [];
  private turn = 0;
  private starter = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private onChange: (game: Game) => void) {}

  start(name: string, botCount: number, difficulty: Difficulty, addJoana: boolean, joanaAvailable: boolean): void {
    this.resetState();
    const names = shuffle(['Sophia', 'Nina', 'Laura', 'Georgia', 'Eduardo', 'Francisco']);
    this.seats = [this.seat(humanId, name)];
    for (let i = 0; i < botCount; i++) {
      const last = i === botCount - 1;
      const pool: readonly BotLevel[] = last && joanaAvailable ? [...regularLevels, 'joana'] : regularLevels;
      const level = last && addJoana && joanaAvailable ? 'joana'
        : difficulty === 'random' ? pool[randomInt(pool.length)] : difficulty;
      this.seats.push(this.seat(`bot-${i}`, level === 'joana' ? 'Joana' : last ? 'Nico' : names[i], level));
    }
    this.game.match_seed = randomInt(2 ** 32);
    const classes = dealClasses(this.game.match_seed, this.seats.findIndex(seat => seat.bot_level === 'joana'), this.seats.length);
    this.seats.forEach((seat, index) => { seat.character = classes[index]; });
    this.game.round = 1;
    this.deal();
    this.publish();
  }

  reset(): void {
    this.resetState();
    this.publish();
  }

  setPace(pace: Pace): void {
    this.game.pace = pace;
    this.publish();
  }

  bid(bid: number): void {
    const game = this.game;
    if (game.phase !== 'bidding' || this.seats[0].bid !== null || game.prepared_bid !== null) return;
    if (!Number.isInteger(bid) || bid < 0 || bid > game.cards_per_player) return;
    game.prepared_bid = bid;
    if (this.turn === 0) this.publish();
    else this.emitState();
  }

  play(card: Card): void {
    if (this.game.phase !== 'playing' || this.game.face_down || this.game.current_trick.some(play => play.player_id === humanId)) return;
    const hand = this.seats[0].hand;
    const choice = legalCards(hand, this.lead).find(candidate => cardKey(candidate) === cardKey(card));
    if (!choice) return;
    this.game.face_down = choice;
    if (this.turn === 0) this.publish();
    else this.emitState(); // Keep the opponent's existing timer.
  }

  private canAct(phase: Game['phase']): boolean {
    return this.game.phase === phase && this.turn === 0 && Date.now() >= this.game.ready_at_ms;
  }

  private resetState(): void {
    clearTimeout(this.timer);
    this.game = { ...emptyGame(), pace: this.game.pace };
    this.seats = [];
  }

  private seat(id: string, name: string, bot_level: BotLevel | null = null): Seat {
    return { id, name, bot_level, is_bot: bot_level !== null, score: 0, bid: null, tricks: 0, hand: [], voidSuits: new Set() };
  }

  private get lead(): Suit | undefined { return this.game.current_trick[0]?.card.suit; }

  private scale(ms: number): number {
    const speed = this.game.pace.speed_percent;
    return speed ? Math.floor(ms * 100 / speed) : 0;
  }

  private deal(): void {
    const game = this.game;
    const cards = shuffle([...deck]);
    game.cards_per_player = Math.min(game.round, 14 - game.round);
    for (const player of this.seats) {
      player.hand = [];
      player.bid = null;
      player.tricks = 0;
      player.voidSuits.clear();
    }
    for (let card = 0; card < game.cards_per_player; card++) {
      for (let offset = 1; offset <= this.seats.length; offset++) {
        this.seats[(game.dealer_index + offset) % this.seats.length].hand.push(cards.pop()!);
      }
    }
    game.prepared_bid = null;
    game.phase = 'bidding';
    this.turn = this.starter = (game.dealer_index + 1) % this.seats.length;
    game.current_trick = [];
    game.last_trick = null;
    game.won_tricks = [];
    game.cards_seen = [];
    const timing = { started_at_ms: Date.now(), shuffle_ms: this.scale(1570), step_ms: this.scale(86), throw_ms: this.scale(450) };
    game.deal_timing = timing;
    game.ready_at_ms = timing.started_at_ms + timing.shuffle_ms + (game.cards_per_player * this.seats.length - 1) * timing.step_ms + timing.throw_ms;
  }

  private applyBid(bid: number): void {
    this.seats[this.turn].bid = bid;
    this.game.ready_at_ms = 0;
    this.turn = (this.turn + 1) % this.seats.length;
    if (this.turn === this.starter) this.game.phase = 'playing';
  }

  private reveal(card: Card): void {
    const game = this.game;
    const seat = this.seats[this.turn];
    if (this.lead && card.suit !== this.lead) seat.voidSuits.add(this.lead);
    game.cards_seen = [...game.cards_seen, card];
    game.current_trick = [...game.current_trick, { player_id: seat.id, card }];
    game.ready_at_ms = 0;
    if (game.current_trick.length < this.seats.length) {
      this.turn = (this.turn + 1) % this.seats.length;
      return;
    }
    const { player_id: winner_id } = trickWinner(game.current_trick);
    this.turn = this.starter = this.seats.findIndex(player => player.id === winner_id);
    this.seats[this.turn].tricks++;
    const collect_at_ms = Date.now() + this.scale(420 + game.pace.collect_pause_ms);
    const sweep_ms = this.scale(900);
    game.last_trick = { cards: game.current_trick, winner_id, collect_at_ms, sweep_ms };
    game.won_tricks = [...game.won_tricks, game.last_trick];
    game.current_trick = [];
    if (this.seats.every(player => player.hand.length === 0)) this.finishStage();
    const pause = game.phase === 'playing' ? game.pace.next_trick_pause_ms : game.pace.next_stage_pause_ms;
    game.ready_at_ms = collect_at_ms + sweep_ms + this.scale(pause);
  }

  private finishStage(): void {
    const game = this.game;
    const results = this.seats.map(seat => {
      const bid = seat.bid!;
      const points = score(bid, seat.tricks);
      seat.score += points;
      return { player_id: seat.id, bid, tricks: seat.tricks, points, total: seat.score };
    });
    game.history = [...game.history, { round: game.round, cards_per_player: game.cards_per_player, results }];
    game.phase = game.round === 13 ? 'finished' : 'round_complete';
  }

  private emitState(): void {
    const game = this.game;
    const active = game.phase === 'bidding' || game.phase === 'playing';
    const hand = (this.seats[0]?.hand ?? []).filter(card => card !== game.face_down);
    const mayStage = game.phase === 'playing' && !game.face_down && !game.current_trick.some(play => play.player_id === humanId);
    this.onChange({
      ...game,
      clock_ms: Date.now(),
      players: this.seats.map(({ hand: cards, voidSuits, ...player }, index) => ({ ...player, hand_count: index === 0 ? hand.length : cards.length })),
      turn_player_id: active ? this.seats[this.turn].id : null,
      lead_suit: this.lead ?? null,
      own_hand: hand,
      legal_cards: mayStage ? legalCards(hand, this.lead) : [],
    });
  }

  private publish(): void {
    const game = this.game;
    if (game.prepared_bid !== null && this.canAct('bidding')) {
      this.applyBid(game.prepared_bid);
      game.prepared_bid = null;
    }
    const prepared = game.face_down;
    if (prepared) {
      const hand = this.seats[0].hand;
      if (!legalCards(hand, this.lead).includes(prepared)) game.face_down = null;
      else if (this.canAct('playing')) {
        game.face_down = null;
        hand.splice(hand.indexOf(prepared), 1);
        this.reveal(prepared);
      }
    }
    this.emitState();
    clearTimeout(this.timer);
    const stageEnd = game.phase === 'round_complete';
    const bot = (game.phase === 'bidding' || game.phase === 'playing') && this.turn !== 0;
    if (!stageEnd && !bot && !game.face_down && game.prepared_bid === null) return;
    const { bot_min_ms, bot_max_ms } = game.pace;
    const wait = Math.max(0, game.ready_at_ms - Date.now()) + (bot ? this.scale(bot_min_ms + randomInt(bot_max_ms - bot_min_ms + 1)) : 0);
    this.timer = setTimeout(() => {
      if (stageEnd) {
        game.round++;
        game.dealer_index = (game.dealer_index + 1) % this.seats.length;
        this.deal();
      } else if (bot) {
        const action = decideBot(game, this.seats, this.turn, this.starter);
        if (typeof action === 'number') this.applyBid(action);
        else {
          const hand = this.seats[this.turn].hand;
          hand.splice(hand.indexOf(action), 1);
          this.reveal(action);
        }
      }
      this.publish();
    }, wait);
  }
}
