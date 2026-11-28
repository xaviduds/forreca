import { rankLabel, type Card, type Suit } from './types';

export type Language = 'en' | 'pt-BR';
let current: Language = 'pt-BR';
const text = Array.from(document.querySelectorAll<HTMLElement>('[data-en]'), element => ({
  element, pt: element.textContent!, en: element.dataset.en!,
}));
const labels = Array.from(document.querySelectorAll<HTMLElement>('[data-en-label]'), element => ({
  element, pt: element.getAttribute('aria-label')!, en: element.dataset.enLabel!,
}));

export function setLanguage(language: Language): void {
  current = language;
  document.documentElement.lang = language;
  for (const { element, pt, en } of text) element.textContent = tr(pt, en);
  for (const { element, pt, en } of labels) element.setAttribute('aria-label', tr(pt, en));
  document.querySelector('meta[name="description"]')?.setAttribute('content', tr(
    'Jogue Forreca contra até seis bots em uma mesa 3D.',
    'Play Forreca against up to six bots at a 3D table.',
  ));
}

export function tr(pt: string, en: string): string {
  return current === 'en' ? en : pt;
}

export function suitName(suit: Suit): string {
  return tr(
    { clubs: 'paus', diamonds: 'ouros', hearts: 'copas', spades: 'espadas' }[suit],
    { clubs: 'clubs', diamonds: 'diamonds', hearts: 'hearts', spades: 'spades' }[suit],
  );
}

export function cardName(card: Card): string {
  return `${rankLabel(card.rank)} ${tr('de', 'of')} ${suitName(card.suit)}`;
}
