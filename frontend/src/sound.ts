import type { CharacterClass } from './cast';
import type { Language } from './language';
import { cardKey, type Game, type Player } from './types';
import cues from './audio/cues.json';
import cardsUrl from './audio/cards.mp3';
import englishUrl from './audio/en.mp3';
import portugueseUrl from './audio/pt-BR.mp3';

const urls = { cards: cardsUrl, en: englishUrl, 'pt-BR': portugueseUrl };
type Bank = keyof typeof urls;
// Each voice bank has eight numbers, two cheers and three rueful reactions.
const voices: Record<CharacterClass, [voice: number, rate: number, cheers: boolean]> = {
  gaucho: [0, .96, false], cangaceiro: [1, .94, true], cria: [1, 1.08, true],
  viking: [0, .91, true], necromancer: [0, .88, false], paladin: [1, .93, false],
  mage: [2, .97, false], joana: [2, .89, true], ranger: [2, 1.03, false],
  bard: [1, 1.02, true], duelist: [2, 1.07, true],
};
const pick = (count: number) => Math.floor(Math.random() * count);

export class TableSound {
  private context?: AudioContext;
  private buffers = new Map<Bank, Promise<AudioBuffer | null>>();
  private active = new Set<AudioBufferSourceNode>();
  private generation = 0;
  private voiceFreeAt = 0;
  private language: Language = 'pt-BR';

  start(language: Language): void {
    this.language = language;
    if (!window.AudioContext) return;
    try { this.context ??= new AudioContext(); } catch { return; }
    void this.context.resume().catch(() => {});
    this.load('cards');
    this.load(language);
  }

  stop(): void {
    this.generation++;
    this.voiceFreeAt = 0;
    for (const source of this.active) source.stop();
    this.active.clear();
  }

  private load(bank: Bank): Promise<AudioBuffer | null> {
    let buffer = this.buffers.get(bank);
    if (!buffer) {
      const context = this.context!;
      buffer = fetch(urls[bank]).then(async response => {
        if (!response.ok) throw new Error(response.statusText);
        return context.decodeAudioData(await response.arrayBuffer());
      }).catch(() => { this.buffers.delete(bank); return null; });
      this.buffers.set(bank, buffer);
    }
    return buffer;
  }

  private async play(bank: Bank, index: number, volume: number, rate: number, delay = 0, maxLength = Infinity): Promise<void> {
    const context = this.context;
    if (!context || document.hidden) return;
    const generation = this.generation;
    const intended = context.currentTime + Math.max(0, delay) / 1000;
    const buffer = await this.load(bank);
    if (!buffer || generation !== this.generation || document.hidden || context.state !== 'running') return;
    const speaking = bank !== 'cards';
    const now = context.currentTime;
    if (now - intended > (speaking ? 1.5 : .22)) return;
    const when = Math.max(now, intended, speaking ? this.voiceFreeAt : 0);
    const [offset, length] = cues[bank][index];
    const duration = Math.min(length / 1000, maxLength);
    const end = when + duration / rate;
    if (speaking) this.voiceFreeAt = end + .035;

    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    gain.gain.setValueAtTime(volume, when);
    gain.gain.setValueAtTime(volume, Math.max(when, end - .035));
    gain.gain.linearRampToValueAtTime(0, end);
    source.connect(gain).connect(context.destination);
    this.active.add(source);
    source.onended = () => { this.active.delete(source); source.disconnect(); gain.disconnect(); };
    source.start(when, offset / 1000, duration);
  }

  private card(first: number, variants: number, volume: number, delay = 0, maxLength = Infinity): void {
    void this.play('cards', first + pick(variants), volume, .95 + Math.random() * .12, delay, maxLength);
  }

  private speak(player: Player, reaction: boolean, delay = 0): void {
    const [voice, rate, cheers] = voices[player.character ?? 'gaucho'];
    const line = reaction ? (cheers ? 8 + pick(2) : 10 + pick(3)) : player.bid!;
    void this.play(this.language, voice * 13 + line, reaction ? .37 : .52, rate, delay);
  }

  update(previous: Game, next: Game): void {
    const newStage = previous.match_seed !== next.match_seed || previous.round !== next.round;
    if (newStage || next.phase === 'lobby') this.stop();
    if (!this.context || document.hidden || next.phase === 'lobby') return;
    if (newStage && next.deal_timing) {
      const { shuffle_ms, step_ms, started_at_ms } = next.deal_timing;
      const start = started_at_ms - Date.now();
      if (shuffle_ms > 0) {
        this.card(8, 1, .11, start, shuffle_ms / 1000);
        for (let i = 0; i < next.cards_per_player * next.players.length; i++) {
          this.card(0, 3, .085, start + shuffle_ms + i * step_ms, Math.min(.19, step_ms / 500));
        }
      } else this.card(0, 3, .12);
    }

    for (const player of next.players) {
      if (player.is_bot && player.bid !== null && (newStage || previous.players.find(p => p.id === player.id)?.bid == null)) {
        this.speak(player, false);
      }
    }
    if (newStage) return;
    if (next.face_down && !previous.face_down) this.card(3, 3, .16);
    if (next.cards_seen.length > previous.cards_seen.length) {
      const flipped = previous.face_down && next.cards_seen.slice(previous.cards_seen.length).some(card => cardKey(card) === cardKey(previous.face_down!));
      if (flipped) this.card(0, 3, .18);
      else this.card(3, 3, .19);
    }
    if (!next.last_trick || next.won_tricks.length === previous.won_tricks.length) return;
    const collect = Math.max(0, (next.last_trick.collect_at_ms ?? Date.now()) - Date.now());
    if (next.last_trick.sweep_ms) this.card(6, 2, .15, collect);
    const scored = next.history.length > previous.history.length;
    const winner = next.last_trick.winner_id;
    const losers = next.players.filter(player => player.is_bot && (scored
      ? player.bid !== player.tricks : player.id !== winner));
    if (losers.length && (scored || Math.random() < .16)) this.speak(losers[pick(losers.length)], true, collect);
  }
}
