export type Suit = 'clubs' | 'diamonds' | 'hearts' | 'spades';
export interface Card { suit: Suit; rank: number }
export interface User { id: string; username: string; role: 'admin' | 'player' }
export interface Session { user: User; csrf_token: string }
export type BotLevel = 'nutella' | 'raiz' | 'cuiudo' | 'bagual' | 'gaucho' | 'joana';
export const botLabel: Record<BotLevel, string> = { nutella: 'Nutella', raiz: 'Raiz', cuiudo: 'Cuiudo', bagual: 'Bagual', gaucho: 'Gaúcho', joana: 'Joana' };
export interface Player { id: string; name: string; score: number; bid: number | null; tricks: number; hand_count: number; is_bot?: boolean; bot_level?: BotLevel | null }
export interface PlayedCard { player_id: string; card: Card }
export interface TrickResult { cards: PlayedCard[]; winner_id: string; collect_at_ms?: number; sweep_ms?: number }
export interface Pace {
  speed_percent: number;
  collect_pause_ms: number;
  next_trick_pause_ms: number;
  next_stage_pause_ms: number;
  bot_min_ms: number;
  bot_max_ms: number;
}
export const defaultPace: Pace = {
  speed_percent: 85, collect_pause_ms: 650, next_trick_pause_ms: 480,
  next_stage_pause_ms: 1800, bot_min_ms: 650, bot_max_ms: 1500,
};
export interface RoundResult { round: number; cards_per_player: number; results: { player_id: string; bid: number; tricks: number; points: number; total: number }[] }
export interface Game {
  revision: number;
  phase: 'lobby' | 'bidding' | 'playing' | 'round_complete' | 'finished';
  players: Player[];
  round: number;
  cards_per_player: number;
  max_cards: number;
  dealer_index: number;
  turn_player_id: string | null;
  lead_suit: Suit | null;
  current_trick: PlayedCard[];
  last_trick: TrickResult | null;
  won_tricks?: TrickResult[];
  pace?: Pace;
  deal_timing?: { started_at_ms: number; shuffle_ms: number; step_ms: number; throw_ms: number } | null;
  ready_at_ms?: number;
  server_now_ms?: number;
  own_hand: Card[];
  legal_cards: Card[];
  history: RoundResult[];
  mode?: 'multiplayer' | 'bots';
  match_seed?: number | null;
  cards_seen?: Card[];
  card_probabilities?: { card: Card; probability: number; opponents: { player_id: string; probability: number }[] }[];
}

export const suitSymbol: Record<Suit, string> = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
export const suitName: Record<Suit, string> = { clubs: 'paus', diamonds: 'ouros', hearts: 'copas', spades: 'espadas' };
export const rankLabel = (rank: number): string => ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }[rank] ?? String(rank));
export const cardKey = (card: Card): string => `${card.suit}:${card.rank}`;
export const isRed = (suit: Suit): boolean => suit === 'hearts';
export const initials = (name: string): string => name.trim().slice(0, 2).toUpperCase();
export const emptyGame = (): Game => ({ revision: 0, phase: 'lobby', players: [], round: 0, cards_per_player: 0, max_cards: 0, dealer_index: 0, turn_player_id: null, lead_suit: null, current_trick: [], last_trick: null, own_hand: [], legal_cards: [], history: [] });

export function blockedInTrick(game: Game, userId: string | null, card: Card): boolean {
  if (game.phase !== 'playing' || !userId) return false;
  if (game.turn_player_id === userId) return !game.legal_cards.some(c => cardKey(c) === cardKey(card));
  return !!game.lead_suit && card.suit !== game.lead_suit
    && !game.current_trick.some(play => play.player_id === userId)
    && game.own_hand.some(c => c.suit === game.lead_suit);
}
