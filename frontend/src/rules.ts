import { suitSymbol, type Card, type PlayedCard, type Suit } from './types';

export const deck: Card[] = (Object.keys(suitSymbol) as Suit[]).flatMap(suit =>
  Array.from({ length: 13 }, (_, i) => ({ suit, rank: i + 1 })));
export const randomInt = (length: number): number => Math.floor(Math.random() * length);

export function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export const rankStrength = (card: Card): number => card.rank === 1 ? 14 : card.rank;
export const strength = (card: Card, lead: Suit): number =>
  (card.suit === 'diamonds' ? 30 : card.suit === lead ? 15 : 0) + rankStrength(card);
export const score = (bid: number, tricks: number): number => bid === tricks ? 10 + bid : 0 - bid;

export function legalCards(hand: Card[], lead?: Suit): Card[] {
  return lead && hand.some(card => card.suit === lead) ? hand.filter(card => card.suit === lead) : hand;
}

export function trickWinner(plays: PlayedCard[]): PlayedCard {
  const lead = plays[0].card.suit;
  return plays.reduce((best, play) => strength(play.card, lead) > strength(best.card, lead) ? play : best);
}
