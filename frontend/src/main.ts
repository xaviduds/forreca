import { mountWallInterface, openRoomDialog, renderWallBids } from './wall-interface';
import { cast } from './cast';
import './style.css';
import './walls.css';
import { createFlatRoom } from './flat-room';
import type { RoomWalls } from './walls';
import { CardTable } from './table';
import { cardArtCanvas, cardArtUrl } from './deck-art';
import { blockedInTrick, cardKey, emptyGame, isRed, rankLabel, suitSymbol, type Card, type Game, type Pace, type Suit } from './types';
import { humanId, LocalGame, type Difficulty } from './game';
import { cardName, setLanguage, suitName, tr, type Language } from './language';
import { Television } from './tv';
import { TableSound } from './sound';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const escape = (value: unknown): string => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dialog = (id: string): HTMLDialogElement => $<HTMLDialogElement>(id);
let game = emptyGame();
const local = new LocalGame(applyGame);
const sound = new TableSound();
document.addEventListener('visibilitychange', () => { if (document.hidden) sound.stop(); });
let table: CardTable | null = null;
let room: RoomWalls;
let selectedBid: number | null = null;
let pendingPlay: string | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let manualCounter = false;
let manualKnown = new Set<string>();
let joanaDeadline = 0;
let handOrder: string[] = [];
let reordering = false;
let selectedCard: string | null = null;
let draggingCard: string | null = null;
let tableReadyAt = 0;
let tableTimer: ReturnType<typeof setTimeout> | undefined;
let inspectedCard: Card | null = null;

function publicRound(card?: Card | null) {
  const last = game.last_trick?.cards ?? [];
  if (!card) return game.current_trick.length ? game.current_trick : last;
  const rounds = [game.current_trick, last, ...(game.won_tricks ?? []).map(trick => trick.cards)];
  return rounds.find(plays => plays.some(play => cardKey(play.card) === cardKey(card))) ?? [];
}

function inspectCard(card?: Card): void {
  const plays = publicRound(card), play = card ? plays.find(p => cardKey(p.card) === cardKey(card)) : plays.at(-1);
  if (!play) return;
  inspectedCard = play.card;
  const art = cardArtCanvas(play.card, 'hand');
  const canvas = $<HTMLCanvasElement>('inspection-image');
  canvas.width = art.width; canvas.height = art.height;
  canvas.getContext('2d')!.drawImage(art, 0, 0);
  const name = game.players.find(p => p.id === play.player_id)?.name ?? '';
  $('inspection-name').textContent = `${cardName(play.card)} · ${name}`;
  const d = dialog('card-inspection');
  openRoomDialog(d, room);
  updateInspectionControls();
}

function updateInspectionControls(): void {
  $('inspect-public').classList.toggle('hidden', publicRound().length === 0);
  if (!inspectedCard) return;
  const plays = publicRound(inspectedCard);
  if (!plays.length) { dialog('card-inspection').close(); return; }
  $('inspect-prev').hidden = $('inspect-next').hidden = plays.length < 2;
}

function stepInspectedCard(offset: number): void {
  if (!inspectedCard) return;
  const plays = publicRound(inspectedCard);
  const i = plays.findIndex(play => cardKey(play.card) === cardKey(inspectedCard!));
  if (i >= 0) inspectCard(plays[(i + offset + plays.length) % plays.length].card);
}

$('inspect-public').onclick = () => inspectCard();
$('inspect-prev').onclick = () => stepInspectedCard(-1);
$('inspect-next').onclick = () => stepInspectedCard(1);
dialog('card-inspection').onclose = () => { inspectedCard = null; };
dialog('card-inspection').onkeydown = event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  stepInspectedCard(event.key === 'ArrowLeft' ? -1 : 1);
};

function toast(message: string, error = false): void {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').className = `toast${error ? ' error' : ''}`;
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 5500);
}

const cardWord = (count: number) => count === 1 ? tr('carta', 'card') : tr('cartas', 'cards');

const tv = new Television($<HTMLCanvasElement>('tv-screen'), () => {
  if (performance.now() < joanaDeadline) return;
  joanaDeadline = performance.now() + 30_000;
  updateUnlockWindow();
  setTimeout(updateUnlockWindow, 30_000);
});

function updateUnlockWindow(): void {
  const available = performance.now() < joanaDeadline;
  $('joana-choice').classList.toggle('hidden', !available);
  if (!available) $<HTMLInputElement>('use-joana').checked = false;
}

function pickCard(card: Card): void {
  if (reordering || game.phase !== 'playing' || !game.legal_cards.length) return;
  const key = cardKey(card);
  if (!game.legal_cards.some(legal => cardKey(legal) === key)) {
    toast(tr('Você precisa seguir o naipe inicial.', 'You must follow the opening suit.'), true);
    return;
  }
  if (pendingPlay === key) local.play(card);
  else selectPlay(key);
}

function selectPlay(key: string | null): void {
  pendingPlay = key;
  table?.setPendingCard(key);
  $('hand').querySelectorAll<HTMLElement>('[data-card]').forEach(button => {
    if (!reordering) {
      const selected = button.dataset.card === key;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  });
  updateHandHint();
}

function tableReady(): boolean { return performance.now() >= tableReadyAt; }

function renderLeaderboard(): void {
  $('player-count').textContent = `${game.players.length} / 7`;
  const hasPlayers = game.players.length > 0;
  $('score-empty').hidden = hasPlayers;
  $('leaderboard').hidden = !hasPlayers;
  $('score-stage').textContent = tr(`Rodadas do ciclo ${game.round}`, `Stage ${game.round} tricks`);
  // A stable sort keeps players with equal scores in seating order.
  const players = [...game.players].sort((a, b) => b.score - a.score);
  $('score-rows').innerHTML = players.map((player, i) => {
    const role = player.character ? tr(cast[player.character][0], cast[player.character][1]) : '';
    const bid = player.bid ?? tr('Pendente', 'Pending');
    return `<tr${player.id === humanId ? ' class="is-me"' : ''}>
      <th scope="row"><span class="score-rank">${i + 1}</span> ${escape(player.name)} <small>${escape(role)}</small></th>
      <td>${player.tricks}</td>
      <td class="score-bid${player.bid === null ? ' pending' : ''}">${bid}</td>
      <td>${player.score}</td>
    </tr>`;
  }).join('');
}

function orderedHand(): Card[] {
  const cards = new Map(game.own_hand.map(card => [cardKey(card), card]));
  const ordered = handOrder.flatMap(key => {
    const card = cards.get(key);
    cards.delete(key);
    return card ? [card] : [];
  });
  return [...ordered, ...cards.values()];
}

function updateTable(reordered = false): void {
  table?.update({ ...game, own_hand: orderedHand() }, humanId, reordered);
}

function moveCard(from: string, to: number): void {
  const order = orderedHand().map(cardKey);
  const index = order.indexOf(from);
  if (index < 0 || to < 0 || to >= order.length || index === to) return;
  order.splice(index, 1);
  order.splice(to, 0, from);
  const hadHandFocus = $('hand').contains(document.activeElement);
  handOrder = order;
  updateTable(true);
  renderHand();
  if (reordering || hadHandFocus) {
    $('hand').querySelector<HTMLButtonElement>(`[data-card="${from}"]`)?.focus({ preventScroll: true });
  }
}

function updateHandHint(): void {
  const selected = game.own_hand.find(card => cardKey(card) === pendingPlay);
  $('hand-hint').textContent = selected
    ? `${rankLabel(selected.rank)}${suitSymbol[selected.suit]} ${tr('selecionada · repita ou pressione Enter', 'selected · repeat or press Enter')}`
    : '';
}

function renderHand(): void {
  if (draggingCard) return;
  const hand = orderedHand();
  if (hand.length < 2 || game.face_down) { reordering = false; selectedCard = null; }
  const selected = hand.findIndex(card => cardKey(card) === selectedCard);
  $('reorder-hand').classList.toggle('hidden', hand.length < 2 || !!game.face_down);
  $('reorder-hand').textContent = reordering ? tr('Concluir', 'Done') : tr('Reordenar', 'Reorder');
  $('reorder-hand').setAttribute('aria-pressed', String(reordering));
  $('reorder-controls').classList.toggle('hidden', !reordering);
  $<HTMLButtonElement>('move-left').disabled = selected < 1;
  $<HTMLButtonElement>('move-right').disabled = selected < 0 || selected === hand.length - 1;
  $('hand-count').textContent = hand.length ? `${hand.length} ${cardWord(hand.length)}` : '';
  $('hand').closest('.room-hand')?.classList.toggle('show-hand', reordering);
  $('hand').classList.toggle('many-cards', hand.length > 6);
  updateHandHint();
  if (!hand.length) {
    $('hand').replaceChildren();
    return;
  }
  const legal = new Set((game.legal_cards ?? []).map(cardKey));
  $('hand').innerHTML = hand.map((card, i) => {
    const playable = legal.has(cardKey(card));
    const highlighted = !reordering && pendingPlay === cardKey(card);
    return `<button class="playing-card${blockedInTrick(game, humanId, card) ? ' blocked-card' : ''}${card.suit === 'diamonds' ? ' gold' : isRed(card.suit) ? ' red' : ''}${playable ? ' legal' : ''}${highlighted ? ' is-selected' : ''}" style="--rotation:${(i - (hand.length - 1) / 2) * Math.min(1.2, 5 / hand.length)}deg" data-card="${escape(cardKey(card))}" draggable="${hand.length > 1}" aria-label="${cardName(card)}, ${tr('selecionar', 'select')}" aria-pressed="${reordering ? i === selected : highlighted}"><img class="card-art" src="${cardArtUrl(card)}" alt="" aria-hidden="true" draggable="false" /></button>`;
  }).join('');
  $('hand').querySelectorAll<HTMLButtonElement>('[data-card]').forEach((button, index) => {
    const key = cardKey(hand[index]);
    button.onclick = () => {
      if (draggingCard) return;
      if (reordering) {
        selectedCard = key;
        renderHand();
        $('hand').querySelector<HTMLButtonElement>(`[data-card="${key}"]`)?.focus({ preventScroll: true });
      } else { pickCard(hand[index]); }
    };
    button.ondragstart = event => {
      if (!event.dataTransfer) return;
      draggingCard = key;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', key);
    };
    button.ondragover = event => {
      if (!draggingCard) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      button.classList.toggle('drop-target', draggingCard !== key);
    };
    button.ondragleave = () => button.classList.remove('drop-target');
    button.ondrop = event => {
      event.preventDefault();
      button.classList.remove('drop-target');
      if (!draggingCard) return;
      const source = draggingCard;
      draggingCard = null;
      moveCard(source, index);
    };
    button.ondragend = () => {
      if (!draggingCard) return;
      draggingCard = null;
      renderHand();
    };
    button.onkeydown = event => {
      if (!(event.altKey || reordering) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      moveCard(key, index + (event.key === 'ArrowLeft' ? -1 : 1));
    };
  });
  fitHand();
}

function fitHand(): void {
  const hand = $('hand');
  const count = hand.querySelectorAll('.playing-card').length;
  const card = hand.querySelector<HTMLElement>('.playing-card');
  if (count > 6 && card) {
    const gap = Math.min(-3, (hand.clientWidth - 22 - card.offsetWidth * count) / (count - 1));
    hand.style.setProperty('--card-overlap', `${Math.max(-card.offsetWidth + 8, gap)}px`);
  }
}

function isHumanTurn(phase: Game['phase']): boolean {
  return game.phase === phase && game.turn_player_id === humanId && tableReady();
}

function canChooseBid(): boolean {
  return game.phase === 'bidding' && game.prepared_bid === null
    && game.players.find(player => player.id === humanId)?.bid === null;
}

function renderActions(): void {
  const myTurn = tableReady() && game.turn_player_id === humanId;
  const player = game.players.find(p => p.id === game.turn_player_id);
  const dealer = game.players[game.dealer_index];
  const won = game.players.reduce((total, seat) => total + seat.tricks, 0);
  const trick = Math.min(game.cards_per_player, Math.max(1, won + (tableReady() ? 1 : 0)));
  const detail = game.phase === 'playing'
    ? `${tr('RODADA', 'TRICK')} ${trick}/${game.cards_per_player}`
    : `${game.cards_per_player} ${cardWord(game.cards_per_player).toUpperCase()}`;
  const badge = game.phase === 'lobby' ? 'Forreca'
    : game.phase === 'finished' ? tr('PARTIDA ENCERRADA', 'GAME OVER')
    : `${tr('CICLO', 'STAGE')} ${game.round}/13 · ${detail}`;
  $('round-badge').innerHTML = `<span class="small-dot"></span>${badge}`;
  $('turn-indicator').classList.toggle('active', myTurn);
  $('setup-button').classList.toggle('hidden', game.phase !== 'lobby');
  $('reset-button').classList.toggle('hidden', game.phase === 'lobby');
  $('rule-hint').textContent = game.lead_suit
    ? `${tr('Naipe inicial', 'Opening suit')} · ${suitSymbol[game.lead_suit]} ${suitName(game.lead_suit)} · ${tr('♦ trunfo', '♦ trump')}`
    : tr('Ás acima do rei · ♦ ouros é trunfo', 'Ace high · ♦ diamonds are trump');
  let message = '';
  if (game.phase === 'bidding') {
    if (game.prepared_bid !== null) {
      message = tr(`Pré-aposta de ${game.prepared_bid} confirmada. Entra na sua vez.`, `Bid of ${game.prepared_bid} queued for your turn.`);
    } else if (!tableReady()) {
      message = dealer.id === humanId ? tr('Você está distribuindo.', 'You are dealing.') : tr(`${dealer.name} está distribuindo.`, `${dealer.name} is dealing.`);
    } else if (myTurn) {
      message = tr('Quantas rodadas você vai ganhar?', 'How many tricks will you win?');
    } else message = tr(`${player?.name} está fazendo a aposta.`, `${player?.name} is bidding.`);
  } else if (game.phase === 'playing') {
    if (!tableReady()) message = tr('Recolhendo a rodada.', 'Collecting the trick.');
    else if (game.face_down) {
      message = tr('Carta preparada. Ela vira sozinha na sua vez.', 'Card ready. It turns face up automatically on your turn.');
    } else if (myTurn) {
      message = tr('Sua vez. Selecione uma carta.', 'Your turn. Select a card.');
    } else message = tr(`${player?.name} está escolhendo uma carta.`, `${player?.name} is choosing a card.`);
  } else if (game.phase === 'round_complete' || game.phase === 'finished') {
    const result = game.history.at(-1)?.results.find(r => r.player_id === humanId);
    const hit = result?.bid === result?.tricks;
    const bidResult = hit ? tr('Você acertou a aposta!', 'You matched your bid!') : tr('Você errou a aposta.', 'You missed your bid.');
    if (game.phase === 'round_complete') {
      message = `${bidResult} ${tr('O próximo ciclo começa em instantes.', 'The next stage starts shortly.')}`;
    } else {
      const highest = Math.max(...game.players.map(p => p.score));
      const winners = game.players.filter(p => p.score === highest).map(p => p.name);
      const names = new Intl.ListFormat(document.documentElement.lang).format(winners);
      message = `${bidResult} ${tr('Maior pontuação', 'Highest score')} · ${names}`;
    }
  }
  if (game.phase === 'lobby') message = tr('Configure a partida na parede à esquerda.', 'Set up the game on the left wall.');
  $('turn-message').textContent = message;
  renderWallBids(game.players, game.cards_per_player, game.dealer_index, game.turn_player_id);
  $('action-area').classList.toggle('hidden', !canChooseBid());
  if (canChooseBid()) {
    const input = $<HTMLInputElement>('bid-entry');
    input.placeholder = `0–${game.cards_per_player}`;
    input.setAttribute('aria-label', `${tr('Sua aposta de 0 a', 'Your bid from 0 to')} ${game.cards_per_player}`);
    $('bid-hint').textContent = myTurn
      ? tr('Repita o número ou pressione Enter', 'Repeat the number or press Enter')
      : tr('Pré-aposta · repita o número ou pressione Enter', 'Bid early · repeat the number or press Enter');
    setBid(selectedBid);
  }
  if (!table) renderFlatCard();
}

function renderFlatCard(): void {
  const element = $('face-down-fallback');
  const collecting = game.last_trick && Date.now() < (game.last_trick.collect_at_ms ?? 0) + (game.last_trick.sweep_ms ?? 0);
  const plays = collecting && !game.current_trick.length ? game.last_trick!.cards : game.current_trick;
  const card = game.face_down ?? plays.find(play => play.player_id === humanId)?.card;
  element.classList.toggle('hidden', !card);
  if (!card) {
    delete element.dataset.card;
    return;
  }
  const key = cardKey(card);
  const prepared = !!game.face_down;
  element.classList.toggle('turning', !prepared && game.pace.speed_percent > 0 && element.dataset.card === key);
  element.classList.toggle('prepared', prepared);
  element.dataset.card = key;
  const art = $<HTMLImageElement>('flat-card-face');
  art.src = cardArtUrl(card);
  element.setAttribute('aria-label', prepared ? tr('Carta preparada', 'Prepared card') : cardName(card));
}

function setBid(bid: number | null): void {
  selectedBid = bid;
  const input = $<HTMLInputElement>('bid-entry');
  if (input) input.value = bid === null ? '' : String(bid);
  const submit = $<HTMLButtonElement>('bid-submit');
  if (submit) submit.disabled = bid === null;
}

function confirmBid(): void {
  if (selectedBid === null || !canChooseBid()) return;
  local.bid(selectedBid);
}

function chooseBid(bid: number): void {
  if (bid > game.cards_per_player) return;
  if (selectedBid === bid) confirmBid();
  else setBid(bid);
}

$<HTMLFormElement>('bid-form').onsubmit = event => { event.preventDefault(); confirmBid(); };
$<HTMLInputElement>('bid-entry').oninput = event => {
  const digit = (event.target as HTMLInputElement).value.slice(-1);
  if (!/^\d$/.test(digit) || Number(digit) > game.cards_per_player) setBid(null);
  else chooseBid(Number(digit));
};

document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && target.id !== 'bid-entry'
    && (target.isContentEditable || target.matches('input, textarea, select'))) return;
  const key = event.key;
  if (!/^\d$/.test(key) && key !== 'Enter' && key !== 'Escape') return;
  if (key === 'Enter' && target instanceof Element && target.closest('button, a, summary')) return;
  if (event.repeat) {
    if (isHumanTurn('playing') || canChooseBid()) event.preventDefault();
    return;
  }
  if (canChooseBid()) {
    if (key === 'Enter' && selectedBid === null) return;
    event.preventDefault();
    if (key === 'Enter') confirmBid();
    else if (key === 'Escape') setBid(null);
    else chooseBid(Number(key));
  } else if (game.phase === 'playing' && !reordering) {
    if (key === 'Enter' && target instanceof HTMLElement && target.closest('[data-card]')) return;
    if (key === 'Escape') selectPlay(null);
    else if (!game.face_down) {
      const card = key === 'Enter' ? game.own_hand.find(card => cardKey(card) === pendingPlay) : orderedHand()[Number(key) - 1];
      if (card) {
        event.preventDefault();
        pickCard(card);
      }
    }
  }
});

function renderHistory(): void {
  const names = new Map(game.players.map(p => [p.id, p.name]));
  $('round-history').innerHTML = game.history.length
    ? [...game.history].reverse().map(round => `<section class="history-round"><h3>${tr('Ciclo', 'Stage')} ${round.round}<small>${round.cards_per_player} ${cardWord(round.cards_per_player)} ${tr('por pessoa', 'per player')}</small></h3><table class="history-table"><thead><tr><th>${tr('Jogador', 'Player')}</th><th>${tr('Rodadas ganhas', 'Tricks won')}</th><th>${tr('Apostadas', 'Bid')}</th><th>${tr('Pontos', 'Points')}</th></tr></thead><tbody>${round.results.map(result => `<tr><td>${escape(names.get(result.player_id) ?? '')}</td><td>${result.tricks}</td><td>${result.bid}</td><td class="${result.points > 0 ? 'positive' : 'negative'}">${result.points > 0 ? '+' : ''}${result.points}</td></tr>`).join('')}</tbody></table></section>`).join('')
    : `<p class="history-empty">${tr('Os ciclos concluídos vão aparecer aqui.', 'Completed stages will appear here.')}</p>`;
}

function automaticKnown(): Set<string> {
  return new Set([...game.own_hand, ...game.cards_seen, ...(game.face_down ? [game.face_down] : [])].map(cardKey));
}

function renderCounter(): void {
  const known = manualCounter ? manualKnown : automaticKnown();
  const opponents = game.players.filter(p => p.id !== humanId);
  const remainingOpponents = opponents.reduce((sum, p) => sum + p.hand_count, 0);
  const denominator = 52 - known.size;
  const unseenProbability = denominator > 0 ? remainingOpponents / denominator : 0;
  const active = game.phase !== 'lobby';
  $('counter-auto').setAttribute('aria-pressed', String(!manualCounter));
  $('counter-manual').setAttribute('aria-pressed', String(manualCounter));
  $('counter-copy').textContent = manualCounter
    ? tr('Clique para marcar ou desmarcar cartas conhecidas.', 'Click to mark or unmark known cards.')
    : tr('Suas cartas e as cartas já jogadas são marcadas automaticamente.', 'Your cards and played cards are marked automatically.');
  $('counter-probability-note').textContent = tr('% estimada de estar em uma mão adversária', 'Estimated % in an opponent’s hand');
  $('card-counter-stacks').innerHTML = (['clubs', 'diamonds', 'hearts', 'spades'] as Suit[]).map(suit => `<div class="counter-suit${suit === 'diamonds' ? ' gold' : isRed(suit) ? ' red' : ''}"><div class="counter-suit-heading"><span>${suitSymbol[suit]}</span><strong>${suitName(suit)}</strong>${suit === 'diamonds' ? `<small>${tr('TRUNFO', 'TRUMP')}</small>` : ''}</div><div class="solitaire-stack">${Array.from({ length: 13 }, (_, i) => {
    const card: Card = { suit, rank: i === 0 ? 1 : 14 - i };
    const key = cardKey(card);
    const marked = known.has(key);
    const probability = marked ? 0 : unseenProbability;
    const percent = active ? `${Math.round(Math.max(0, Math.min(1, probability)) * 100)}%` : '—';
    const label = cardName(card);
    const state = marked ? tr('conhecida', 'known') : tr('desconhecida', 'unknown');
    const details = !marked && !manualCounter && active && denominator > 0
      ? opponents.map(player => `${player.name} ${Math.round(100 * player.hand_count / denominator)}%`).join(' · ')
      : '';
    return `<button class="counter-card${marked ? ' known' : ''}" style="--counter-row:${i}" data-counter-card="${escape(key)}" aria-pressed="${marked}" aria-label="${label}, ${state}, ${percent}" title="${escape([label, state, details].filter(Boolean).join(' · '))}">
      <span class="counter-card-face" aria-hidden="true">
        <span class="counter-card-top"><span>${rankLabel(card.rank)}${card.rank === 1 ? '<small>/1</small>' : ''} ${suitSymbol[suit]}</span><small>${percent}</small></span>
        <span class="counter-card-symbol">${suitSymbol[suit]}</span>
      </span>
    </button>`;
  }).join('')}</div></div>`).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-counter-card]').forEach(button => {
    button.onclick = () => {
      if (!manualCounter) { manualKnown = automaticKnown(); manualCounter = true; }
      const key = button.dataset.counterCard!;
      if (manualKnown.has(key)) manualKnown.delete(key); else manualKnown.add(key);
      renderCounter();
    };
  });
}

function render(): void {
  renderLeaderboard(); renderActions(); renderHand(); renderHistory(); renderCounter();
}

function applyGame(next: Game): void {
  sound.update(game, next);
  if (next.round !== game.round || next.match_seed !== game.match_seed) {
    if (dialog('card-inspection').open) dialog('card-inspection').close();
    selectPlay(null);
    selectedBid = null; manualCounter = false; manualKnown.clear();
    handOrder = []; draggingCard = null; selectedCard = null; reordering = false;
  }
  if (next.phase !== 'bidding' || next.prepared_bid !== null) selectedBid = null;
  if (pendingPlay && !next.legal_cards.some(card => cardKey(card) === pendingPlay)) selectPlay(null);
  if (game.face_down && !next.face_down && next.match_seed === game.match_seed && next.own_hand.some(card => cardKey(card) === cardKey(game.face_down!))) {
    toast(tr('Sua carta voltou para a mão. Siga o naipe inicial.', 'Your card returned to your hand. Follow the opening suit.'));
  }
  const delay = Math.max(0, next.ready_at_ms - Date.now());
  clearTimeout(tableTimer);
  tableReadyAt = performance.now() + delay;
  if (delay > 0) tableTimer = setTimeout(() => { renderActions(); renderHand(); }, delay + 10);
  game = next;
  updateInspectionControls();
  updateTable();
  render();
}

const botDifficulty = $<HTMLSelectElement>('bot-difficulty');
const language = $<HTMLSelectElement>('language');
function updateDifficulty(): void {
  const descriptions: Record<Difficulty, string> = {
    nutella: tr('Apostas e jogadas aleatórias.', 'Random bids and plays.'),
    raiz: tr('Joga alto para ganhar e baixo para perder.', 'Plays high to win and low to lose.'),
    cuiudo: tr('Lê as cartas da rodada e ajusta a jogada à aposta.', 'Reads the table and plays to match its bid.'),
    bagual: tr('Simula mãos possíveis antes de decidir.', 'Simulates possible hands before deciding.'),
    gaucho: tr('Avalia mais mãos possíveis para calibrar a aposta e a jogada.', 'Tests more possible hands to refine bids and plays.'),
    random: tr('Sorteia um nível para cada bot.', 'Draws a difficulty for each bot.'),
  };
  $('difficulty-description').textContent = descriptions[botDifficulty.value as Difficulty];
}

function openSetup(): void {
  const setup = dialog('setup-dialog');
  openRoomDialog(setup, room);
  updateUnlockWindow();
}

language.onchange = () => {
  setLanguage(language.value as Language);
  updateDifficulty();
  render();
};
botDifficulty.onchange = updateDifficulty;
updateDifficulty();
$('setup-button').onclick = openSetup;
$('setup-tv').onclick = () => { dialog('setup-dialog').close(); room.focusWall('tv'); };
$<HTMLImageElement>('face-down-art').src = cardArtUrl(null);
$<HTMLFormElement>('setup-form').onsubmit = event => {
  event.preventDefault();
  const unlocked = performance.now() < joanaDeadline;
  dialog('setup-dialog').close();
  room.resetLook();
  sound.start(language.value as Language);
  local.start(tr('Você', 'You'), Number($<HTMLSelectElement>('bot-count').value), botDifficulty.value as Difficulty,
    $<HTMLInputElement>('use-joana').checked, unlocked);
};
$('open-tv').onclick = () => room.focusWall('tv');
$('tune-tv').onclick = () => {
  room.focusWall('tv');
  tv.toggle();
};
$('reset-look').onclick = () => room.resetLook();
$('reorder-hand').onclick = () => { reordering = !reordering; selectedCard = null; selectPlay(null); renderHand(); };
function moveSelected(by: number): void {
  if (selectedCard) moveCard(selectedCard, orderedHand().findIndex(card => cardKey(card) === selectedCard) + by);
}
$('move-left').onclick = () => moveSelected(-1);
$('move-right').onclick = () => moveSelected(1);
$('counter-auto').onclick = () => { manualCounter = false; renderCounter(); };
$('counter-manual').onclick = () => { if (!manualCounter) manualKnown = automaticKnown(); manualCounter = true; renderCounter(); };
$('rules-button').onclick = () => openRoomDialog(dialog('rules-dialog'), room);
$('history-button').onclick = () => { renderHistory(); openRoomDialog(dialog('history-dialog'), room); };
$('pace-button').onclick = () => {
  const pace = game.pace;
  $<HTMLInputElement>('pace-speed').value = String(pace.speed_percent);
  $<HTMLInputElement>('pace-collect').value = String(pace.collect_pause_ms / 1000);
  $<HTMLInputElement>('pace-next-trick').value = String(pace.next_trick_pause_ms / 1000);
  $<HTMLInputElement>('pace-next-stage').value = String(pace.next_stage_pause_ms / 1000);
  $<HTMLInputElement>('pace-bot-min').value = String(pace.bot_min_ms / 1000);
  $<HTMLInputElement>('pace-bot-max').value = String(pace.bot_max_ms / 1000);
  $('pace-error').textContent = '';
  openRoomDialog(dialog('pace-dialog'), room);
};
$<HTMLFormElement>('pace-form').onsubmit = event => {
  event.preventDefault();
  const value = (id: string) => $<HTMLInputElement>(id).valueAsNumber;
  const millis = (id: string) => Math.round(value(id) * 1000);
  const pace: Pace = {
    speed_percent: value('pace-speed'), collect_pause_ms: millis('pace-collect'),
    next_trick_pause_ms: millis('pace-next-trick'), next_stage_pause_ms: millis('pace-next-stage'),
    bot_min_ms: millis('pace-bot-min'), bot_max_ms: millis('pace-bot-max'),
  };
  if (pace.speed_percent !== 0 && (pace.speed_percent < 50 || pace.speed_percent > 300)) {
    $('pace-error').textContent = tr('Escolha de 50% a 300%, ou 0.', 'Choose 50% to 300%, or 0.');
    return;
  }
  if (pace.bot_min_ms > pace.bot_max_ms) {
    $('pace-error').textContent = tr('A espera mínima deve ser menor ou igual à máxima.', 'The minimum delay must be at most the maximum delay.');
    return;
  }
  local.setPace(pace);
  dialog('pace-dialog').close();
};
$('reset-button').onclick = () => openRoomDialog(dialog('reset-dialog'), room);
$('confirm-reset').onclick = () => {
  dialog('reset-dialog').close();
  local.reset();
  openSetup();
};
document.querySelectorAll<HTMLElement>('[data-close]').forEach(button => { button.onclick = () => button.closest('dialog')?.close(); });
document.querySelectorAll<HTMLDialogElement>('dialog').forEach(d => { d.addEventListener('click', event => { if (event.target === d) { const rect = d.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) d.close(); } }); });
new ResizeObserver(fitHand).observe($('hand'));

try {
  table = new CardTable($('canvas-wrap'),
    pickCard,
    (card, target) => moveCard(cardKey(card), orderedHand().findIndex(c => cardKey(c) === cardKey(target))),
    inspectCard,
  );
  room = table.walls;
  $('table-stage').classList.add('room-ready');
  table.update(game, humanId);
} catch {
  table = null;
  room = createFlatRoom($('canvas-wrap'));
}
mountWallInterface(room);
if (!table) {
  room.place($('hand'), .04, .992, .27, .00098, -.14);
  room.place($('face-down-fallback'), .015, .763, -.02, .0014, -Math.PI/2);
}
render();
openSetup();
