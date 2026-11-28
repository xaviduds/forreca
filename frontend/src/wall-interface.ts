import type { RoomWalls, Wall } from './walls';
import { tr } from './language';

const get = (id: string) => document.getElementById(id)!;
const select = (selector: string) => document.querySelector<HTMLElement>(selector)!;

// Use the same forms and live regions on the room surfaces in both renderers.
export function mountWallInterface(room: RoomWalls): void {
  const surfaces = {} as Record<Wall, HTMLElement>;
  for (const id of ['controls', 'counter', 'score', 'tv'] as const) {
    const panel = document.createElement('section');
    panel.className = 'wall';
    surfaces[id] = panel;
    room.mount(id, panel);
  }
  for (const panel of Object.values(surfaces)) {
    panel.addEventListener('click', event => {
      if (event.target instanceof Element && !event.target.closest('button, input, select, a, summary, dialog, canvas, label, [data-card]')) {
        room.focusWall(panel.dataset.wall as Wall);
      }
    });
    const back = (get('wall-return-template') as HTMLTemplateElement).content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
    back.onclick = () => { back.blur(); room.resetLook(); };
    panel.append(back);
  }
  const { controls, counter, score, tv } = surfaces;
  const options = select('.room-options');
  const status = select('.room-status');
  const hand = select('.room-hand');
  const board = select('.room-score');
  const tally = select('.room-counter');
  controls.append(options, hand);
  options.querySelector('.panel-body')!.prepend(get('setup-button'));
  counter.append(tally);
  score.append(board);
  tv.append(status, get('toast'));
  status.append(get('hand-hint'), get('wall-bids'));
  for (const [element, id] of [[options, 'controls'], [board, 'score'], [tally, 'counter']] as const) {
    (element as HTMLDetailsElement).open = true;
    element.querySelector('summary')!.onclick = event => { event.preventDefault(); room.focusWall(id); };
  }
  get('wall-tv-title').onclick = () => room.focusWall('tv');
  get('wall-tv-title').hidden = false;
  for (const id of ['setup-dialog','rules-dialog','pace-dialog','reset-dialog','card-inspection']) controls.append(get(id));
  score.append(get('history-dialog'));
  tv.append(get('tv-screen'));
  for (const panel of Object.values(surfaces)) {
    const face = document.createElement('div');
    face.className = 'wall-face';
    face.append(...panel.childNodes);
    panel.append(face);
  }
  const tuner = select('.wall-tv-footer');
  tv.append(tuner, tv.querySelector('.wall-return')!);
  for (const el of document.querySelectorAll<HTMLElement>('.wall dialog')) el.dataset.scroll = '';
  // Keep the entire 3D area accessible, including form controls and links.
  const container = get('canvas-wrap');
  container.removeAttribute('role');
  container.addEventListener('focusin', event => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) return;
    const panel = event.target.closest<HTMLElement>('[data-wall]');
    if (panel) room.focusWall(panel.dataset.wall as Wall);
  });
  document.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
    const dialog = document.querySelector<HTMLDialogElement>('.wall dialog[open]');
    if (event.key === 'Escape') {
      dialog?.close();
      (document.activeElement as HTMLElement | null)?.blur();
      room.resetLook();
      return;
    }
    if (dialog || (event.target instanceof Element && event.target.closest('input,select,textarea'))) return;
    const shortcuts: Record<string, Wall> = { m:'controls', t:'tv', p:'score', c:'counter' };
    const wall = shortcuts[event.key.toLowerCase()];
    if (wall) { event.preventDefault(); room.focusWall(wall); }
  });
}

export function openRoomDialog(dialog: HTMLDialogElement, room: RoomWalls): void {
  const panel = dialog.closest<HTMLElement>('[data-wall]');
  if (!panel) return;
  for (const other of document.querySelectorAll<HTMLDialogElement>('.wall dialog[open]')) {
    if (other !== dialog) other.close();
  }
  room.focusWall(panel.dataset.wall as Wall);
  if (!dialog.open) dialog.show();
}

export function renderWallBids(players: {id: string; name: string; bid: number | null}[], cards: number, dealer: number, turn: string | null): void {
  const panel = get('wall-bids');
  const header = document.createElement('h3');
  header.textContent = tr(`Apostas · ${cards} ${cards === 1 ? 'carta' : 'cartas'} por pessoa`, `Bids · ${cards} ${cards === 1 ? 'card' : 'cards'} per player`);
  panel.replaceChildren();
  if (!players.length) return;
  panel.append(header);
  for (const [index, player] of players.entries()) {
    const name = document.createElement('span'), value = document.createElement('b');
    name.textContent = player.name;
    value.textContent = player.bid === null ? '—' : String(player.bid);
    if (player.id === turn) name.classList.add('active-bidder');
    if (index === dealer) {
      const mark = document.createElement('small');
      mark.className = 'dealer-mark';
      mark.textContent = 'D';
      mark.title = tr('Distribuidor', 'Dealer');
      name.append(mark);
    }
    name.append(value);
    panel.append(name);
  }
}
