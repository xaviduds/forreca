export const cast = {
  gaucho: ['Gaúcho', 'Gaúcho'],
  cangaceiro: ['Cangaceiro', 'Cangaceiro'],
  cria: ['Cria do RJ', 'Cria do RJ'],
  necromancer: ['Necromante esqueleto', 'Skeleton necromancer'],
  viking: ['Guerreiro viking', 'Viking warrior'],
  mage: ['Maga', 'Mage'],
  paladin: ['Paladino', 'Paladin'],
  joana: ['Vó colorada', 'Inter grandmother'],
  ranger: ['Patrulheira', 'Ranger'],
  bard: ['Bardo', 'Bard'],
  duelist: ['Duelista', 'Duelist'],
} as const;

export type CharacterClass = keyof typeof cast;

/** The ten regular classes are drawn without replacement. */
export function dealClasses(seed: number, joanaSeat: number, seats: number): (CharacterClass | null)[] {
  const deck = (Object.keys(cast) as CharacterClass[]).filter(kind => kind !== 'joana');
  let random = (seed ^ 0x739b12a5) >>> 0;
  for (let i = deck.length - 1; i > 0; i--) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((random / 2 ** 32) * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return Array.from({ length: seats }, (_, seat) => seat === 0 ? null : seat === joanaSeat ? 'joana' : deck.pop()!);
}
