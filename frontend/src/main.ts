import './style.css';
import { CardTable } from './table';
import { cardArtCanvas, cardArtUrl } from './deck-art';
import { blockedInTrick, botLabel, cardKey, defaultPace, emptyGame, initials, isRed, rankLabel, suitName, suitSymbol, type BotLevel, type Card, type Game, type Pace, type Session, type Suit, type User } from './types';
import { Television } from './tv';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const escape = (value: unknown): string => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dialog = (id: string): HTMLDialogElement => $<HTMLDialogElement>(id);
let session: Session | null = null;
let game = emptyGame();
let table: CardTable | null = null;
let busy = false;
let registerMode = false;
let selectedBid: number | null = null;
let pendingPlay: string | null = null;
let socket: WebSocket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let socketAttempt = 0;
let seatPositions: ({ x: number; y: number } | null)[] = [];
const setupOrder = new Set<string>();
let manualCounter = false;
let manualKnown = new Set<string>();
let joanaDeadline = 0;
let joanaServerExpiry = 0;
let joanaTimer: ReturnType<typeof setInterval> | undefined;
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
  $('inspection-name').textContent = `${rankLabel(play.card.rank)} de ${suitName[play.card.suit]} · ${name}`;
  const d = dialog('card-inspection');
  if (!d.open) d.showModal();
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

class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
interface TvStatus { joana_unlocked: boolean; expires_at_ms: number; remaining_ms: number }

async function api<T>(path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    if (session?.csrf_token) headers['X-CSRF-Token'] = session.csrf_token;
  }
  const response = await fetch(`/api${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'include', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.error?.message ?? (response.status === 401 ? 'Entre na sua conta para continuar.' : 'Não foi possível falar com a mesa. Tente novamente.'), data?.error?.code);
  return data as T;
}

function toast(message: string, error = false): void {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').className = `toast${error ? ' error' : ''}`;
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 5500);
}

function updateUnlockWindow(): void {
  const seconds = Math.max(0, Math.ceil((joanaDeadline - performance.now()) / 1000));
  const unlocked = seconds > 0;
  const adminLobby = session?.user.role === 'admin' && game.phase === 'lobby';
  const seated = game.players.some(p => p.bot_level === 'joana');
  $('joana-choice').classList.toggle('hidden', !unlocked);
  $('joana-setup-time').textContent = `${seconds} s · 1 vaga`;
  if (!unlocked) $<HTMLInputElement>('use-joana').checked = false;
  $('tv-setup').classList.toggle('hidden', !unlocked || !adminLobby);
  $('joana-lobby').classList.toggle('hidden', !adminLobby || (!unlocked && !seated));
  $('joana-lobby-time').textContent = unlocked ? `Joana disponível por ${seconds} s` : 'O prazo da Joana acabou.';
  $('reopen-tv').classList.toggle('hidden', unlocked || !seated);
  const start = $<HTMLButtonElement>('start-button');
  if (start) start.disabled = busy || (seated && !unlocked);
  tv.setUnlockTime(seconds);
  table?.setTvUnlocked(unlocked);
  if (!unlocked) clearInterval(joanaTimer);
}

function showUnlock(status: TvStatus | null, startedAt = performance.now()): void {
  if (status && status.expires_at_ms < joanaServerExpiry) return;
  joanaServerExpiry = status?.expires_at_ms ?? 0;
  joanaDeadline = status?.joana_unlocked ? startedAt + status.remaining_ms : 0;
  clearInterval(joanaTimer);
  joanaTimer = setInterval(updateUnlockWindow, 250);
  updateUnlockWindow();
}

const tv = new Television(dialog('tv-dialog'), $<HTMLCanvasElement>('tv-screen'), $('tv-status'), async () => {
  if (!session) {
    dialog('tv-dialog').close();
    openAuth(false);
    return;
  }
  const account = session.user.id;
  const startedAt = performance.now();
  try {
    const result = await api<TvStatus>('/game/tv', { letters: 'sci' });
    if (session?.user.id !== account) return;
    showUnlock(result, startedAt);
    if (result.joana_unlocked) toast('Joana desbloqueada. Você tem 30 segundos para começar a partida.');
  } catch (error) {
    $('tv-status').textContent = error instanceof Error ? error.message : 'Não foi possível sintonizar a TV.';
  }
});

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

function pickCard(card: Card): void {
  if (busy || reordering) return;
  const key = cardKey(card);
  if (pendingPlay === key && tableReady() && game.phase === 'playing' && game.turn_player_id === session?.user.id) {
    if (game.legal_cards.some(legal => cardKey(legal) === key)) void playCard(card);
    else toast('Essa carta não pode ser jogada nesta rodada.', true);
  } else selectPlay(key);
}

async function refreshUnlock(): Promise<void> {
  const account = session?.user.id;
  if (!account) return;
  const startedAt = performance.now();
  try {
    const result = await api<TvStatus>('/game/tv');
    if (session?.user.id === account) {
      showUnlock(result, startedAt);
      tv.retry();
    }
  } catch { /* A failed status check can be retried when setup opens. */ }
}

function connection(message: string, offline = false): void {
  $('connection').innerHTML = `<span></span>${escape(message)}`;
  $('connection').classList.toggle('offline', offline);
}

function orderedPlayers() {
  const ownIndex = game.players.findIndex(p => p.id === session?.user.id);
  return ownIndex < 0 ? [...game.players] : [...game.players.slice(ownIndex), ...game.players.slice(0, ownIndex)];
}

function renderSeats(): void {
  const ordered = orderedPlayers();
  const count = ordered.length || 7;
  $('seats').innerHTML = Array.from({ length: count }, (_, i) => {
    const p = ordered[i];
    const point = seatPositions[i];
    if (point === null) return '';
    const angle = Math.PI / 2 - i * Math.PI * 2 / count;
    const style = point ? `left:${point.x}px;top:${point.y}px` : `left:${50 + Math.cos(angle) * 38}%;top:${45 + Math.sin(angle) * 32}%`;
    if (!p) return `<div class="seat empty" style="${style}"><div class="seat-avatar">＋</div><div class="seat-name">Lugar à mesa</div></div>`;
    const me = p.id === session?.user.id;
    const turn = p.id === game.turn_player_id;
    const dealer = game.players[game.dealer_index]?.id === p.id && game.phase !== 'lobby';
    const label = p.bot_level && p.bot_level !== 'joana' ? ` · ${botLabel[p.bot_level]}` : '';
    return `<div class="seat${me ? ' is-me' : ''}${turn ? ' is-turn' : ''}" style="${style}"><div class="seat-avatar">${escape(initials(p.name))}${dealer ? '<span class="dealer-chip" title="Distribuidor">D</span>' : ''}</div><div class="seat-name">${escape(p.name)}${me ? ' <small>você</small>' : ''}${label}${dealer ? '<small class="seat-dealer"> D</small>' : ''}</div>${game.phase === 'lobby' ? '' : `<div class="seat-details">${p.tricks} ${p.tricks === 1 ? 'rodada' : 'rodadas'} · aposta ${p.bid ?? '—'}</div>${turn ? `<span class="seat-status is-turn">${game.phase === 'bidding' ? 'APOSTANDO' : 'JOGANDO'}</span>` : ''}`}</div>`;
  }).join('');
}

function renderAccount(): void {
  if (!session) {
    $('account').innerHTML = '<button class="account-button" id="login-button">Entrar na mesa <span>↗</span></button>';
    $('login-button').onclick = () => openAuth(false);
    return;
  }
  $('account').innerHTML = `<button class="account-button" id="logout-button" title="Sair da conta"><span class="account-avatar">${escape(initials(session.user.username))}</span><span class="account-info"><strong>${escape(session.user.username)}</strong><small>${session.user.role === 'admin' ? 'Administrador' : 'Jogador'}</small></span><span aria-hidden="true">↗</span></button>`;
  $('logout-button').onclick = () => void logout();
}

function renderLeaderboard(): void {
  $('player-count').textContent = `${game.players.length} / 7`;
  if (!game.players.length) {
    $('leaderboard').innerHTML = '<div class="empty-players"><span>♧</span><p>A mesa está esperando<br />pela sua turma.</p></div>';
    return;
  }
  const players = game.players.map((p, i) => ({ ...p, index: i })).sort((a, b) => b.score - a.score || a.index - b.index);
  $('leaderboard').innerHTML = players.map((p, i) => `<div class="leader-row${p.id === session?.user.id ? ' is-me' : ''}"><span class="leader-position">${String(i + 1).padStart(2, '0')}</span><span class="leader-avatar">${escape(initials(p.name))}</span><div class="leader-name"><strong>${escape(p.name)}${p.id === session?.user.id ? ' <small>você</small>' : ''}${p.is_bot && !/\bbot\b/i.test(p.name) ? ' <small>bot</small>' : ''}</strong><small>${p.bid === null ? (game.phase === 'lobby' ? 'Pronto para jogar' : 'Aposta pendente') : `${p.tricks} de ${p.bid} ${p.bid === 1 ? 'rodada' : 'rodadas'}`}</small></div><span class="leader-points">${p.score}<small>pts</small></span></div>`).join('');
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
  table?.update({ ...game, own_hand: orderedHand() }, session?.user.id ?? null, reordered);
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
  const isTurn = tableReady() && game.phase === 'playing' && game.turn_player_id === session?.user.id;
  const selected = game.own_hand.find(card => cardKey(card) === pendingPlay);
  $('hand-hint').textContent = selected
    ? `${rankLabel(selected.rank)}${suitSymbol[selected.suit]} selecionada${isTurn ? ' · clique de novo ou pressione Enter' : ''}`
    : '';
}

function renderHand(): void {
  if (draggingCard) return;
  const hand = orderedHand();
  if (hand.length < 2) { reordering = false; selectedCard = null; }
  const selected = hand.findIndex(card => cardKey(card) === selectedCard);
  $('reorder-hand').classList.toggle('hidden', hand.length < 2);
  $('reorder-hand').textContent = reordering ? 'Concluir' : 'Reordenar';
  $('reorder-hand').setAttribute('aria-pressed', String(reordering));
  $('reorder-controls').classList.toggle('hidden', !reordering);
  $<HTMLButtonElement>('move-left').disabled = selected < 1;
  $<HTMLButtonElement>('move-right').disabled = selected < 0 || selected === hand.length - 1;
  $('hand-count').textContent = hand.length ? `${hand.length} ${hand.length === 1 ? 'carta' : 'cartas'}` : '';
  $('hand').closest('.room-hand')?.classList.toggle('show-hand', reordering);
  $('hand').classList.toggle('many-cards', hand.length > 6);
  updateHandHint();
  if (!hand.length) {
    const ownPlayer = game.players.find(p => p.id === session?.user.id);
    const text = game.phase === 'round_complete' || game.phase === 'finished' ? 'Todas as cartas foram jogadas. Bom jogo!' : !session ? 'Um lugar na mesa está esperando por você.' : !ownPlayer ? 'O administrador pode adicionar você à mesa.' : 'A próxima boa carta pode ser a sua.';
    $('hand').innerHTML = `<div class="hand-empty"><span>♠</span><p>${escape(text)}</p></div>`;
    return;
  }
  const legal = new Set((game.legal_cards ?? []).map(cardKey));
  const myTurn = tableReady() && game.phase === 'playing' && game.turn_player_id === session?.user.id;
  $('hand').innerHTML = hand.map((card, i) => {
    const playable = myTurn && legal.has(cardKey(card));
    const highlighted = !reordering && pendingPlay === cardKey(card);
    return `<button class="playing-card${blockedInTrick(game, session?.user.id ?? null, card) ? ' blocked-card' : ''}${card.suit === 'diamonds' ? ' gold' : isRed(card.suit) ? ' red' : ''}${playable ? ' legal' : ''}${highlighted ? ' is-selected' : ''}" style="--rotation:${(i - (hand.length - 1) / 2) * Math.min(1.2, 5 / hand.length)}deg" data-card="${escape(cardKey(card))}" draggable="${hand.length > 1}" aria-label="${rankLabel(card.rank)} de ${suitName[card.suit]}, selecionar" aria-pressed="${reordering ? i === selected : highlighted}"><img class="card-art" src="${cardArtUrl(card)}" alt="" aria-hidden="true" draggable="false" /></button>`;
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

function renderActions(): void {
  const admin = session?.user.role === 'admin';
  const myTurn = tableReady() && game.turn_player_id === session?.user.id;
  const current = game.players.find(p => p.id === game.turn_player_id);
  $('setup-button').classList.toggle('hidden', !admin || game.phase !== 'lobby');
  $('reset-button').classList.toggle('hidden', !admin || !game.players.length);
  $('pace-button').classList.toggle('hidden', !admin);
  const won = game.players.reduce((total, player) => total + player.tricks, 0);
  const trick = Math.min(game.cards_per_player, Math.max(1, won + (tableReady() ? 1 : 0)));
  const cycleDetail = game.phase === 'playing'
    ? `RODADA ${trick}/${game.cards_per_player}`
    : `${game.cards_per_player} ${game.cards_per_player === 1 ? 'CARTA' : 'CARTAS'}`;
  $('round-badge').innerHTML = `<span class="small-dot"></span>${game.phase === 'lobby' ? (game.mode === 'bots' ? 'MESA DE TREINO' : 'MESA ABERTA') : game.phase === 'finished' ? 'PARTIDA ENCERRADA' : `CICLO ${game.round}/13 · ${cycleDetail}`}`;
  $('turn-indicator').classList.toggle('active', myTurn);
  $('rule-hint').textContent = game.lead_suit ? `Naipe: ${suitSymbol[game.lead_suit]} ${suitName[game.lead_suit]} · ♦ trunfo` : 'Ás acima do K · ♦ ouro é trunfo';
  let message = 'A turma está chegando. A mesa já está pronta.';
  let content = '';
  if (!session) {
    message = 'Entre para encontrar a sua turma.';
    content = '<div class="login-cta"><p>Uma mesa compartilhada, cartas só suas.<br />Entre na conta para começar.</p><button class="primary-button" id="join-button">Entrar na mesa <span>→</span></button></div>';
  } else if (game.phase === 'lobby') {
    if (admin) {
      message = game.players.length ? 'Turma reunida. Vamos distribuir?' : 'Escolha quem vai jogar na sua mesa.';
      content = game.players.length >= 2 ? '<button class="primary-button" id="start-button">Embaralhar e distribuir</button>' : '';
    } else message = 'O administrador está preparando a mesa.';
  } else if (!tableReady() && (game.phase === 'bidding' || game.phase === 'playing')) {
    const dealer = game.players[game.dealer_index];
    message = game.phase === 'bidding'
      ? (dealer?.id === session.user.id ? 'Você está embaralhando e distribuindo.' : `${dealer?.name ?? 'A mesa'} está embaralhando e distribuindo.`)
      : 'Recolhendo a rodada.';
  } else if (game.phase === 'bidding') {
    message = myTurn ? 'Seu palpite. Quantas rodadas você vai ganhar?' : `${current?.name ?? 'O próximo jogador'} está fazendo a aposta.`;
    if (myTurn) {
      content = `<form class="bid-entry" id="bid-form"><input id="bid-entry" aria-label="Sua aposta, de 0 a ${game.cards_per_player}" inputmode="numeric" maxlength="1" autocomplete="off" value="${selectedBid ?? ''}" placeholder="0–${game.cards_per_player}"><button type="submit" id="bid-submit" aria-label="Confirmar aposta" ${selectedBid === null || busy ? 'disabled' : ''}>↵</button><span>Repita o número ou pressione Enter</span></form>`;
    }
  } else if (game.phase === 'playing') {
    message = myTurn ? 'Sua vez. Selecione uma carta e confirme a jogada.' : `${current?.name ?? 'O próximo jogador'} está escolhendo uma carta.`;
    content = !game.players.some(p => p.id === session?.user.id) ? '<p class="waiting-note">Você está acompanhando a partida como espectador.</p>' : '';
  } else if (game.phase === 'round_complete') {
    message = 'O próximo ciclo começa em instantes.';
  } else if (game.phase === 'finished') {
    const highest = Math.max(...game.players.map(p => p.score));
    const winners = game.players.filter(p => p.score === highest).map(p => p.name);
    message = `Boa partida! ${winners.join(' e ')} ${winners.length === 1 ? 'ficou' : 'ficaram'} com a maior pontuação.`;
  }
  if (game.phase === 'round_complete' || game.phase === 'finished') {
    const result = game.history.at(-1)?.results.find(r => r.player_id === session?.user.id);
    if (result) message = `${result.bid === result.tricks ? 'Você acertou a aposta!' : 'Você errou a aposta.'} ${message}`;
  }
  $('turn-message').textContent = message;
  $('action-area').innerHTML = content;
  $('join-button')?.addEventListener('click', () => openAuth(false));
  $('start-button')?.addEventListener('click', () => void mutate('/game/start', {}));
  const bidForm = $<HTMLFormElement>('bid-form');
  if (bidForm) {
    bidForm.onsubmit = event => { event.preventDefault(); confirmBid(); };
    $<HTMLInputElement>('bid-entry').oninput = event => {
      const digit = (event.target as HTMLInputElement).value.slice(-1);
      if (!/^\d$/.test(digit) || Number(digit) > game.cards_per_player) setBid(null);
      else chooseBid(Number(digit));
    };
  }
  if (busy) $('action-area').querySelectorAll<HTMLButtonElement>('button').forEach(b => b.disabled = true);
  updateUnlockWindow();
}

function setBid(bid: number | null): void {
  selectedBid = bid;
  const input = $<HTMLInputElement>('bid-entry');
  if (input) input.value = bid === null ? '' : String(bid);
  const submit = $<HTMLButtonElement>('bid-submit');
  if (submit) submit.disabled = bid === null || busy;
}

function confirmBid(): void {
  if (selectedBid === null || busy || !tableReady() || game.phase !== 'bidding' || game.turn_player_id !== session?.user.id) return;
  const bid = selectedBid;
  void mutate('/game/bid', { bid });
}

function chooseBid(bid: number): void {
  if (bid > game.cards_per_player) return;
  if (selectedBid === bid) confirmBid();
  else setBid(bid);
}

document.addEventListener('keydown', event => {
  if (busy || !session || !tableReady() || game.turn_player_id !== session.user.id || document.querySelector('dialog[open]')) return;
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && target.id !== 'bid-entry'
    && (target.isContentEditable || target.matches('input, textarea, select'))) return;
  const key = event.key;
  if (!/^\d$/.test(key) && key !== 'Enter' && key !== 'Escape') return;
  if (game.phase === 'bidding') {
    if (key === 'Enter' && selectedBid === null) return;
    event.preventDefault();
    if (key === 'Enter') confirmBid();
    else if (key === 'Escape') setBid(null);
    else chooseBid(Number(key));
    return;
  }
  if (game.phase !== 'playing' || reordering) return;
  if (key === 'Escape') { selectPlay(null); return; }
  if (key === 'Enter') {
    const card = game.own_hand.find(card => cardKey(card) === pendingPlay);
    if (card) { event.preventDefault(); void playCard(card); }
    return;
  }
  const card = orderedHand()[Number(key) - 1];
  if (!card) return;
  event.preventDefault();
  if (!game.legal_cards.some(legal => cardKey(legal) === cardKey(card))) {
    selectPlay(null);
    toast('Essa carta não pode ser jogada nesta rodada.', true);
    return;
  }
  if (pendingPlay === cardKey(card)) void playCard(card);
  else selectPlay(cardKey(card));
});

function renderHistory(): void {
  const names = new Map(game.players.map(p => [p.id, p.name]));
  $('round-history').innerHTML = game.history.length ? [...game.history].reverse().map(round => `<section class="history-round"><h3>Ciclo ${round.round}<small>${round.cards_per_player} ${round.cards_per_player === 1 ? 'carta' : 'cartas'} por pessoa</small></h3><table class="history-table"><thead><tr><th>Jogador</th><th>Aposta</th><th>Rodadas ganhas</th><th>Pontos</th></tr></thead><tbody>${round.results.map(result => `<tr><td>${escape(names.get(result.player_id) ?? 'Jogador')}</td><td>${result.bid}</td><td>${result.tricks}</td><td class="${result.points > 0 ? 'positive' : result.points < 0 ? 'negative' : ''}">${result.points > 0 ? '+' : ''}${result.points}</td></tr>`).join('')}</tbody></table></section>`).join('') : '<p class="history-empty">As boas histórias ainda estão por vir.<br />Os ciclos concluídos vão aparecer aqui.</p>';
}

function automaticKnown(): Set<string> {
  return new Set([...(game.own_hand ?? []), ...(game.cards_seen ?? [])].map(cardKey));
}

function renderCounter(): void {
  const known = manualCounter ? manualKnown : automaticKnown();
  const estimates = new Map((game.card_probabilities ?? []).map(p => [cardKey(p.card), p]));
  const opponents = game.players.filter(p => p.id !== session?.user.id);
  const remainingOpponents = opponents.reduce((sum, p) => sum + p.hand_count, 0);
  const denominator = 52 - known.size;
  const manualProbability = denominator > 0 ? Math.min(1, remainingOpponents / denominator) : 0;
  const active = game.phase !== 'lobby' && Boolean(session);
  $('counter-auto').setAttribute('aria-pressed', String(!manualCounter));
  $('counter-manual').setAttribute('aria-pressed', String(manualCounter));
  $('counter-copy').textContent = manualCounter ? 'Modo manual: clique para marcar ou desmarcar cartas conhecidas. Volte ao automático para usar só sua mão e as cartas públicas.' : 'Sua mão e as cartas já jogadas são marcadas automaticamente. Clique em uma carta para ajustar manualmente.';
  $('counter-probability-note').textContent = `${manualCounter ? 'Estimativa manual' : 'Estimativa'}: % de estar em uma mão adversária`;
  $('card-counter-stacks').innerHTML = (['clubs', 'diamonds', 'hearts', 'spades'] as Suit[]).map(suit => `<div class="counter-suit${suit === 'diamonds' ? ' gold' : isRed(suit) ? ' red' : ''}"><div class="counter-suit-heading"><span>${suitSymbol[suit]}</span><strong>${suit === 'diamonds' ? 'Ouro' : suitName[suit]}</strong>${suit === 'diamonds' ? '<small>TRUNFO</small>' : ''}</div><div class="solitaire-stack">${Array.from({ length: 13 }, (_, i) => {
    const card: Card = { suit, rank: i === 0 ? 1 : 14 - i };
    const key = cardKey(card);
    const marked = known.has(key);
    const estimate = estimates.get(key);
    const probability = marked ? 0 : manualCounter ? manualProbability : estimate?.probability ?? 0;
    const percent = active ? `${Math.round(Math.max(0, Math.min(1, probability)) * 100)}%` : '—';
    const details = !manualCounter && estimate ? estimate.opponents.map(p => `${game.players.find(player => player.id === p.player_id)?.name ?? 'Jogador'}: ${Math.round(p.probability * 100)}%`).join(' · ') : '';
    const label = `${rankLabel(card.rank)}${card.rank === 1 ? '/1' : ''} de ${suitName[suit]}`;
    return `<button class="counter-card${marked ? ' known' : ''}" style="--counter-row:${i}" data-counter-card="${escape(key)}" aria-pressed="${marked}" aria-label="${label}, ${marked ? 'conhecida' : 'desconhecida'}, ${active ? percent + ' de chance estimada em uma mão adversária' : 'aguardando partida'}. Clique para ${marked ? 'desmarcar' : 'marcar'} manualmente." title="${escape(label + (marked ? ' · conhecida' : '') + (details ? ' · ' + details : ''))}">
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
  renderAccount(); renderLeaderboard(); renderSeats(); renderActions(); renderHand(); renderHistory(); renderCounter();
}

function applyGame(next: Game): void {
  if (next.revision < game.revision) return;
  if (next.round !== game.round || next.match_seed !== game.match_seed) {
    if (dialog('card-inspection').open) dialog('card-inspection').close();
    selectedBid = null; manualCounter = false; manualKnown.clear();
    handOrder = []; draggingCard = null; selectedCard = null; reordering = false;
  }
  if (next.phase !== game.phase || next.turn_player_id !== game.turn_player_id || next.round !== game.round) {
    selectedBid = null;
  }
  if (pendingPlay && !next.own_hand.some(card => cardKey(card) === pendingPlay)) selectPlay(null);
  const delay = Math.max(0, (next.ready_at_ms ?? 0) - (next.server_now_ms ?? Date.now()));
  clearTimeout(tableTimer);
  tableReadyAt = performance.now() + delay;
  if (delay > 0) tableTimer = setTimeout(() => { renderActions(); renderHand(); }, delay + 10);
  game = next;
  updateInspectionControls();
  updateTable();
  render();
}

async function refresh(): Promise<void> {
  if (!session) return;
  try { applyGame(await api<Game>('/game')); }
  catch (e) { if (e instanceof ApiError && e.status === 401) { clearSession(); toast('Sua sessão terminou. Entre novamente.', true); } }
}

async function mutate(path: string, body: object): Promise<void> {
  if (busy || !session) return;
  busy = true; renderActions(); renderHand();
  try {
    const next = await api<Game>(path, { ...body, expected_revision: game.revision });
    applyGame(next);
  } catch (e) {
    if (!(path === '/game/play' && e instanceof ApiError && e.code === 'stale_revision')) {
      toast(e instanceof Error ? e.message : 'Não foi possível completar a jogada.', true);
    }
    if (e instanceof ApiError && e.status === 409) await refresh();
    if (e instanceof ApiError && e.code === 'bot_locked') await refreshUnlock();
    if (e instanceof ApiError && e.status === 401) clearSession();
  } finally { busy = false; renderActions(); renderHand(); }
}

async function playCard(card: Card): Promise<void> {
  if (busy || !tableReady() || game.phase !== 'playing' || game.turn_player_id !== session?.user.id) return;
  if (!game.legal_cards.some(c => cardKey(c) === cardKey(card))) return;
  await mutate('/game/play', { card });
}

function connectLive(): void {
  socket?.close();
  clearTimeout(retryTimer); clearInterval(pollTimer);
  if (!session) return;
  const url = new URL('/api/game/ws', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const current = new WebSocket(url);
  socket = current;
  current.onopen = () => { socketAttempt = 0; clearInterval(pollTimer); connection('Mesa conectada · ao vivo'); };
  current.onmessage = event => {
    if (socket !== current || !session) return;
    try { const next = JSON.parse(event.data) as Game; if (typeof next.revision === 'number' && Array.isArray(next.players)) applyGame(next); } catch { /* Ignore a malformed frame; polling recovers state. */ }
  };
  current.onerror = () => current.close();
  current.onclose = () => {
    if (socket !== current || !session) return;
    connection('Reconectando · atualização periódica', true);
    clearInterval(pollTimer);
    pollTimer = setInterval(() => void refresh(), 3000);
    retryTimer = setTimeout(connectLive, Math.min(15000, 1000 * 2 ** socketAttempt++));
  };
}

function clearSession(): void {
  session = null; game = emptyGame(); manualCounter = false; manualKnown.clear();
  updateInspectionControls();
  handOrder = []; draggingCard = null; selectedCard = null; reordering = false;
  selectedBid = null; selectPlay(null);
  showUnlock(null);
  const previous = socket; socket = null; previous?.close();
  clearTimeout(retryTimer); clearInterval(pollTimer);
  clearTimeout(tableTimer); tableReadyAt = 0;
  table?.update(game, null);
  connection('Entre para conectar à mesa', true);
  render();
}

function openAuth(register: boolean): void {
  registerMode = register;
  $('auth-title').textContent = register ? 'Seu lugar começa aqui.' : 'Tem lugar para você.';
  $('auth-copy').textContent = register ? 'Crie sua conta. Depois, o administrador pode adicionar você à mesa.' : 'Entre na sua conta para encontrar a turma.';
  $('auth-submit').innerHTML = register ? 'Criar minha conta <span>→</span>' : 'Entrar na mesa <span>→</span>';
  $('auth-switch-label').innerHTML = register ? 'Já faz parte da turma? <button class="text-button" id="auth-switch">Entrar na conta</button>' : 'Primeira vez por aqui? <button class="text-button" id="auth-switch">Criar uma conta</button>';
  $('auth-switch').onclick = () => openAuth(!registerMode);
  $<HTMLInputElement>('password').autocomplete = register ? 'new-password' : 'current-password';
  $('auth-error').textContent = '';
  if (!dialog('auth-dialog').open) dialog('auth-dialog').showModal();
}

async function logout(): Promise<void> {
  try { await api('/auth/logout', {}); clearSession(); toast('Você saiu da conta. Até a próxima rodada!'); }
  catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível sair.', true); }
}

async function openSetup(): Promise<void> {
  if (session?.user.role !== 'admin') return;
  setupOrder.clear();
  $('setup-error').textContent = '';
  $('user-choices').innerHTML = '<p class="waiting-note">Buscando a turma…</p>';
  dialog('setup-dialog').showModal();
  void refreshUnlock();
  try {
    const { users } = await api<{ users: User[] }>('/users');
    for (const p of game.players) if (users.some(user => user.id === p.id)) setupOrder.add(p.id);
    setupOrder.add(session.user.id);
    const choices = $('user-choices');
    choices.innerHTML = users.map(user => `<label class="user-choice"><input type="checkbox" name="player" value="${escape(user.id)}" ${setupOrder.has(user.id) ? 'checked' : ''} ${user.id === session?.user.id ? 'disabled' : ''} /><span>${escape(user.username)}${user.id === session?.user.id ? ' (você)' : ''}</span><small></small></label>`).join('');
    const showOrder = () => {
      const seats = [...setupOrder];
      choices.querySelectorAll<HTMLInputElement>('input').forEach(input => {
        const seat = seats.indexOf(input.value);
        input.closest('label')!.querySelector('small')!.textContent = seat < 0 ? '' : `Lugar ${seat + 1}`;
      });
    };
    showOrder();
    choices.onchange = event => {
      const input = event.target as HTMLInputElement;
      if (input.checked) setupOrder.add(input.value);
      else setupOrder.delete(input.value);
      showOrder();
    };
    if (users.length < 2) $('setup-error').textContent = 'Convide mais uma pessoa para criar uma conta. São necessários pelo menos 2 jogadores.';
  } catch (e) { $('setup-error').textContent = e instanceof Error ? e.message : 'Não foi possível buscar os jogadores.'; }
}

$<HTMLFormElement>('auth-form').onsubmit = async event => {
  event.preventDefault();
  const button = $<HTMLButtonElement>('auth-submit'); button.disabled = true;
  $('auth-error').textContent = '';
  try {
    session = await api<Session>(registerMode ? '/auth/register' : '/auth/login', { username: $<HTMLInputElement>('username').value.trim(), password: $<HTMLInputElement>('password').value });
    game = emptyGame();
    dialog('auth-dialog').close(); $<HTMLInputElement>('password').value = '';
    await refresh(); render(); connectLive(); toast(`Bom ter você por aqui, ${session.user.username}.`);
    void refreshUnlock();
  } catch (e) { $('auth-error').textContent = e instanceof Error ? e.message : 'Não foi possível entrar.'; }
  finally { button.disabled = false; }
};

$<HTMLFormElement>('setup-form').onsubmit = async event => {
  event.preventDefault();
  if (!session) return;
  const ids = [...setupOrder];
  if (ids.length < 2 || ids.length > 7) { $('setup-error').textContent = 'Escolha de 2 a 7 jogadores, incluindo você.'; return; }
  const button = $<HTMLButtonElement>('setup-submit'); button.disabled = true;
  try { applyGame(await api<Game>('/game/players', { player_ids: ids, expected_revision: game.revision })); dialog('setup-dialog').close(); toast('Turma reunida. A mesa está pronta!'); }
  catch (e) { $('setup-error').textContent = e instanceof Error ? e.message : 'Não foi possível preparar a mesa.'; }
  finally { button.disabled = false; }
};

$('setup-button').onclick = () => void openSetup();
const descriptions: Record<Exclude<BotLevel, 'joana'> | 'random', string> = {
  nutella: 'Apostas e jogadas imprevisíveis.',
  raiz: 'Joga alto quando precisa ganhar e baixo quando quer perder.',
  cuiudo: 'Lê as cartas da rodada e ajusta a jogada à aposta.',
  bagual: 'Simula mãos possíveis antes de decidir.',
  gaucho: 'Avalia mais mãos possíveis para calibrar o palpite e a jogada.',
  random: 'Sorteia um nível para cada bot quando a partida começa.',
};
const botDifficulty = $<HTMLSelectElement>('bot-difficulty');
function updateDifficulty(): void {
  $('difficulty-description').textContent = descriptions[botDifficulty.value as keyof typeof descriptions];
}
botDifficulty.onchange = updateDifficulty;
updateDifficulty();
$('setup-bots').onclick = async () => {
  if (session?.user.role !== 'admin') return;
  const button = $<HTMLButtonElement>('setup-bots'); button.disabled = true;
  $('setup-error').textContent = '';
  try { applyGame(await api<Game>('/game/bots', {
    bot_count: Number($<HTMLSelectElement>('bot-count').value),
    difficulty: botDifficulty.value,
    joana: $<HTMLInputElement>('use-joana').checked,
    expected_revision: game.revision,
  })); dialog('setup-dialog').close(); toast('Bots na mesa. Pronto para testar o palpite?'); }
  catch (e) {
    $('setup-error').textContent = e instanceof Error ? e.message : 'Não foi possível preparar os bots.';
    if (e instanceof ApiError && e.code === 'bot_locked') await refreshUnlock();
  }
  finally { button.disabled = false; }
};
$('open-tv').onclick = () => tv.open();
$('reopen-tv').onclick = () => tv.open();
$('tv-setup').onclick = () => { dialog('tv-dialog').close(); void openSetup(); };
$('reset-look').onclick = () => table?.resetLook();
$('reorder-hand').onclick = () => { reordering = !reordering; selectedCard = null; selectPlay(null); renderHand(); };
function moveSelected(by: number): void {
  if (selectedCard) moveCard(selectedCard, orderedHand().findIndex(card => cardKey(card) === selectedCard) + by);
}
$('move-left').onclick = () => moveSelected(-1);
$('move-right').onclick = () => moveSelected(1);
$('counter-auto').onclick = () => { manualCounter = false; renderCounter(); };
$('counter-manual').onclick = () => { if (!manualCounter) manualKnown = automaticKnown(); manualCounter = true; renderCounter(); };
$('rules-button').onclick = () => dialog('rules-dialog').showModal();
$('history-button').onclick = () => { renderHistory(); dialog('history-dialog').showModal(); };
$('pace-button').onclick = () => {
  if (session?.user.role !== 'admin') return;
  const pace = game.pace ?? defaultPace;
  $<HTMLInputElement>('pace-speed').value = String(pace.speed_percent);
  $<HTMLInputElement>('pace-collect').value = String(pace.collect_pause_ms / 1000);
  $<HTMLInputElement>('pace-next-trick').value = String(pace.next_trick_pause_ms / 1000);
  $<HTMLInputElement>('pace-next-stage').value = String(pace.next_stage_pause_ms / 1000);
  $<HTMLInputElement>('pace-bot-min').value = String(pace.bot_min_ms / 1000);
  $<HTMLInputElement>('pace-bot-max').value = String(pace.bot_max_ms / 1000);
  $('pace-error').textContent = '';
  dialog('pace-dialog').showModal();
};
$<HTMLFormElement>('pace-form').onsubmit = async event => {
  event.preventDefault();
  if (session?.user.role !== 'admin') return;
  const value = (id: string) => $<HTMLInputElement>(id).valueAsNumber;
  const millis = (id: string) => Math.round(value(id) * 1000);
  const pace: Pace = {
    speed_percent: value('pace-speed'), collect_pause_ms: millis('pace-collect'),
    next_trick_pause_ms: millis('pace-next-trick'), next_stage_pause_ms: millis('pace-next-stage'),
    bot_min_ms: millis('pace-bot-min'), bot_max_ms: millis('pace-bot-max'),
  };
  const save = $<HTMLButtonElement>('pace-save');
  save.disabled = true;
  $('pace-error').textContent = '';
  try {
    applyGame(await api<Game>('/game/pace', pace));
    dialog('pace-dialog').close();
  } catch (error) {
    $('pace-error').textContent = error instanceof Error ? error.message : 'Não foi possível salvar.';
  } finally { save.disabled = false; }
};
$('reset-button').onclick = () => dialog('reset-dialog').showModal();
$('confirm-reset').onclick = () => { dialog('reset-dialog').close(); void mutate('/game/reset', {}); };
document.querySelectorAll<HTMLElement>('[data-close]').forEach(button => { button.onclick = () => button.closest('dialog')?.close(); });
document.querySelectorAll<HTMLDialogElement>('dialog').forEach(d => { d.addEventListener('click', event => { if (event.target === d) { const rect = d.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) d.close(); } }); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session) { void refresh(); void refreshUnlock(); }
});
new ResizeObserver(fitHand).observe($('hand'));

try {
  table = new CardTable($('canvas-wrap'),
    positions => { seatPositions = positions; renderSeats(); },
    pickCard,
    () => tv.open(),
    (card, target) => moveCard(cardKey(card), orderedHand().findIndex(c => cardKey(c) === cardKey(target))),
    inspectCard,
  );
  $('table-stage').classList.add('room-ready');
  table.update(game, null);
} catch {
  $('table-message').classList.remove('hidden');
  seatPositions = [];
}
render();
connection('Entre para conectar à mesa', true);
try { session = await api<Session>('/auth/me'); await refresh(); render(); connectLive(); void refreshUnlock(); }
catch (e) { if (!(e instanceof ApiError && e.status === 401)) connection('Servidor indisponível · tente novamente', true); }

window.addEventListener('pagehide', () => { socket?.close(); table?.dispose(); });
