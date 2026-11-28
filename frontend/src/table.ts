import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { blockedInTrick, cardKey, defaultPace, type Card, type Game, type PlayedCard, type TrickResult } from './types';
import { CARD } from './fixtures';
import { RoomWalls } from './walls';
import { cardArtCanvas } from './deck-art';
import { buildPlayer, buildRoom, SEATED_EYE, surfaceMap, TABLE, woodFinish, type PlayerActor, type PlayerReaction } from './room';

type ReleasedCard = { from: THREE.Vector3; tilt: number; roll?: number };


type Motion = {
  object: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3;
  fromRotation: number; toRotation: number; start: number; duration: number; arc: number;
  fromWorld?: boolean; startTilt?: number; endTilt?: number; startRoll?: number;
  playerId?: string;
};
type Collection = {
  winnerId: string;
  key: string;
  round: number;
  gatherAt: number;
  duration: number;
  destination: THREE.Vector3;
  cards: { mesh: THREE.Mesh; offset: THREE.Vector3; angle: number; from?: THREE.Vector3; fromAngle?: number }[];
};
type RoundReaction = {
  round: number;
  start: number;
  end: number;
  static: boolean;
  results: Map<string, boolean>;
};

const gatherCenter = new THREE.Vector3(.16, TABLE.surface + .025, -.04);
const stockCorner = new THREE.Vector3(-TABLE.width / 2 + .111, TABLE.surface + .001, -TABLE.depth / 2 + .111);
const easeOut = (progress: number) => 1 - (1 - progress) ** 3;
const trickKey = (trick: TrickResult) => trick.cards.map(play => cardKey(play.card)).join(',');

const bidGestureMs = 3200;

export class CardTable {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(55, 1, .035, 30);
  private renderer: THREE.WebGLRenderer;
  private deck = new THREE.Group();
  private deckLayers: THREE.InstancedMesh;
  private deckTransform = new THREE.Object3D();
  private deckWasShuffling = false;
  private dealStarted: number | null = null;
  private publicPreviews = new Map<THREE.Mesh, THREE.Mesh>();
  private heldCards = new THREE.Group();
  private faceDown: THREE.Mesh | null = null;
  private tableCards = new Map<string, THREE.Mesh>();
  private collections: Collection[] = [];
  private wonPiles = new THREE.Group();
  private pileKey = '';
  private figures = new THREE.Group();
  private actors = new Map<string, PlayerActor>();
  private roundReaction: RoundReaction | null = null;
  private reactionContext = '';
  private seenResults = new Set<number>();
  private deckOrigin = new THREE.Vector3(-.24, TABLE.surface + .0013, -.13);
  private shuffler: string | null = null;
  private shuffleStarted = 0;
  private lastFrame = 0;
  private lastShadowUpdate = 0;
  private appearanceKey = '';
  private dirty = true;
  private invalidate = () => { this.dirty = true; };
  readonly walls: RoomWalls;
  private spectator = false;
  private pointerDrag: { id: number; x: number; y: number; startX: number; startY: number; moving: boolean; card: Card | null } | null = null;
  private motions: Motion[] = [];
  private observer: ResizeObserver;
  private materials = new Map<string, THREE.Material[]>();
  private artTextures = new Map<string, THREE.CanvasTexture>();
  private ownMaterials = new Map<string, THREE.Material[]>();
  private ownTextures = new Map<string, THREE.CanvasTexture>();
  private contactGeometry = new THREE.PlaneGeometry(.072, .100);
  private contactMaterial: THREE.MeshBasicMaterial | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private cardGeometry = new THREE.BoxGeometry(CARD.width, CARD.thickness, CARD.length);
  private pendingCard: string | null = null;
  private lastGame: Game | null = null;
  private bidGestures = new Map<string, { count: number; started: number }>();
  private userId: string | null = null;
  private shuffleUntil = 0;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private width = 1;
  private height = 1;
  private seatPoints: THREE.Vector3[] = [];
  private seatIds: string[] = [];

  constructor(private container: HTMLElement, private onCard: (card: Card) => void,
    private onReorder: (card: Card, target: Card) => void,
    private onInspect?: (card: Card) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.03;
    this.container.appendChild(this.renderer.domElement);
    this.walls = new RoomWalls(container, this.camera, this.invalidate);
    this.scene.background = new THREE.Color(0x5e6558);
    buildRoom(this.scene, this.invalidate);
    this.positionCamera();
    this.makeTable();
    this.scene.add(new THREE.HemisphereLight(0xfff1df, 0x73604d, 1.02));
    const light = new THREE.DirectionalLight(0xffe6c5, 1.55);
    light.position.set(-2.1, 3.1, 1.05);
    light.target.position.set(0, .55, -.4);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    Object.assign(light.shadow.camera, { left: -2.55, right: 2.55, top: 2.40, bottom: -2.40, near: .5, far: 8 });
    light.shadow.normalBias = .002;
    light.shadow.bias = -.00015;
    this.scene.add(light, light.target);
    const fill = new THREE.DirectionalLight(0xcbdaf1, .64);
    fill.position.set(2.3, 1.8, -2.25);
    this.scene.add(fill);
    // Cards stay in front of the seated body while the player looks around.
    this.heldCards.position.set(0, SEATED_EYE, .91);
    this.heldCards.rotation.x = 0;
    this.scene.add(this.heldCards);
    this.scene.add(this.camera, this.deck, this.figures, this.wonPiles);
    this.deckLayers = new THREE.InstancedMesh(this.cardGeometry, this.cardMaterials(null), 52);
    this.deckLayers.count = 0;
    this.deckLayers.castShadow = this.deckLayers.receiveShadow = true;
    this.deckLayers.frustumCulled = false;
    this.deckLayers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.deck.add(this.deckLayers);
    this.setSeatPoints(7);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.container);
    this.container.addEventListener('pointerdown', this.startLook, true);
    this.container.addEventListener('pointermove', this.moveLook);
    this.container.addEventListener('pointerup', this.endLook);
    this.container.addEventListener('pointercancel', () => { this.pointerDrag = null; });
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
    document.addEventListener('visibilitychange', () => this.renderer.setAnimationLoop(document.hidden ? null : this.frame));
  }

  private makeTable(): void {
    const { width, depth, surface } = TABLE;
    const wood = woodFinish(this.invalidate);
    const base = new THREE.Mesh(new RoundedBoxGeometry(width, .066, depth, 4, .024), wood);
    base.position.y = surface - .038;
    base.receiveShadow = base.castShadow = true;
    this.scene.add(base);
    for (const x of [-1.0, 1.0]) {
      for (const z of [-.438, .438]) {
        const leg = new THREE.Mesh(new RoundedBoxGeometry(.073, .690, .073, 2, .008), wood);
        leg.position.set(x, .345, z);
        leg.castShadow = true;
        this.scene.add(leg);
      }
    }
    for (const side of [-1, 1]) {
      const apron = new THREE.Mesh(new RoundedBoxGeometry(width - .18, .095, .028, 3, .005), wood);
      apron.position.set(0, surface - .106, side * (depth / 2 - .088));
      apron.castShadow = apron.receiveShadow = true;
      this.scene.add(apron);
    }
    const cloth = surfaceMap('felt', 8, 4, this.invalidate);
    const felt = new THREE.Mesh(
      new RoundedBoxGeometry(width - .134, .012, depth - .13, 4, .005),
      new THREE.MeshStandardMaterial({ color: 0xd1dfc3, roughness: .96, map: cloth, bumpMap: cloth, bumpScale: .00045 }),
    );
    felt.position.y = surface - .006;
    felt.receiveShadow = true;
    this.scene.add(felt);
    const x = width / 2 - .092, z = depth / 2 - .09;
    const points = [[-x, -z], [x, -z], [x, z], [-x, z]].map(([px, pz]) =>
      new THREE.Vector3(px, surface + .0003, pz));
    this.scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xd1af74, transparent: true, opacity: .32 })));
  }

  private faceTexture(card: Card | null): THREE.CanvasTexture {
    const key = card ? cardKey(card) : 'back';
    const cached = this.artTextures.get(key);
    if (cached) return cached;
    const texture = new THREE.CanvasTexture(cardArtCanvas(card));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.artTextures.set(key, texture);
    return texture;
  }

  private cardMaterials(card: Card | null): THREE.Material[] {
    const key = card ? cardKey(card) : 'back';
    if (!this.materials.has(key)) {
      const edge = new THREE.MeshStandardMaterial({ color: 0xe7e2d4, roughness: .9 });
      const top = new THREE.MeshStandardMaterial({ map: this.faceTexture(card), roughness: .83, alphaTest: .5 });
      const back = new THREE.MeshStandardMaterial({ map: this.faceTexture(null), roughness: .83, alphaTest: .5 });
      this.materials.set(key, [edge, edge, top, back, edge, edge]);
    }
    return this.materials.get(key)!;
  }

  private ownCardMaterials(card: Card): THREE.Material[] {
    const key = cardKey(card);
    if (!this.ownMaterials.has(key)) {
      const texture = new THREE.CanvasTexture(cardArtCanvas(card, 'hand'));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.ownTextures.set(key, texture);
      const edge = new THREE.MeshStandardMaterial({ color: 0xe9e5da, roughness: .85 });
      // The close hand remains as readable as a real card held toward the light,
      // independent of which dim corner of the room the player looks toward.
      const face = new THREE.MeshBasicMaterial({ map: texture, alphaTest: .5, toneMapped: false });
      const dim = { value: 0 };
      face.userData.dim = dim;
      face.onBeforeCompile = shader => {
        shader.uniforms.cardDim = dim;
        shader.fragmentShader = 'uniform float cardDim;\n' + shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           float gray = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
           diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(gray), 0.62) * 0.64, cardDim);`
        );
      };
      const back = new THREE.MeshStandardMaterial({ map: this.faceTexture(null), alphaTest: .5, roughness: .83 });
      this.ownMaterials.set(key, [edge, edge, face, back, edge, edge]);
    }
    return this.ownMaterials.get(key)!;
  }

  private pruneOwnMaterials(keep: ReadonlySet<string>): void {
    for (const [key, materials] of this.ownMaterials) {
      if (keep.has(key)) continue;
      new Set(materials).forEach(material => material.dispose());
      this.ownTextures.get(key)?.dispose();
      this.ownTextures.delete(key);
      this.ownMaterials.delete(key);
    }
  }

  private contactShadow(): THREE.Mesh {
    if (!this.contactMaterial) {
      const canvas = document.createElement('canvas');
      canvas.width = 144; canvas.height = 200;
      const ctx = canvas.getContext('2d')!;
      ctx.shadowColor = '#101713'; ctx.shadowBlur = 7; ctx.shadowOffsetX = -2; ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#101713'; ctx.beginPath(); ctx.roundRect(9, 12, 126, 176, 6); ctx.fill();
      const map = new THREE.CanvasTexture(canvas);
      this.contactMaterial = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: .21, depthWrite: false, toneMapped: false });
    }
    const shadow = new THREE.Mesh(this.contactGeometry, this.contactMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(-.0004, -.00043, .0002);
    // The shadow belongs to the card's own paper plane and never intercepts a
    // click or puts a dark room shadow across the neighbouring face artwork.
    shadow.raycast = () => {};
    return shadow;
  }

  private makeCard(card: Card | null): THREE.Mesh {
    const mesh = new THREE.Mesh(this.cardGeometry, this.cardMaterials(card));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private setSeatPoints(count: number): void {
    const layouts: Record<number, [number, number][]> = {
      2: [[0, .91], [0, -.93]],
      3: [[0, .91], [.55, -.93], [-.55, -.93]],
      4: [[0, .91], [1.48, 0], [0, -.93], [-1.48, 0]],
      5: [[0, .91], [1.48, 0], [.53, -.93], [-.53, -.93], [-1.48, 0]],
      6: [[0, .91], [1.48, 0], [.48, -.93], [-.48, -.93], [-1.48, 0], [-.71, .93]],
      7: [[0, .91], [.71, .93], [1.48, 0], [.52, -.93], [-.52, -.93], [-1.48, 0], [-.71, .93]],
    };
    this.seatPoints = (layouts[count] ?? layouts[7]).map(([x, z]) => new THREE.Vector3(x, 0, z));
  }

  private animationMs(ms: number): number {
    const speed = this.lastGame?.pace?.speed_percent ?? defaultPace.speed_percent;
    return speed ? Math.floor(ms * 100 / speed) : 0;
  }

  private sceneTime(game: Game, timestamp: number, now: number): number {
    return now + timestamp - game.clock_ms;
  }

  update(game: Game, userId: string | null, reordered = false): void {
    const previous = this.lastGame;
    const now = performance.now();
    const newStage = !previous || game.round !== previous.round || game.match_seed !== previous.match_seed || userId !== this.userId;
    if (newStage || (game.phase !== 'bidding' && game.phase !== 'playing')) this.bidGestures.clear();
    // The last bid and the start of play arrive together in the same snapshot.
    if (game.phase === 'bidding' || (!newStage && previous.phase === 'bidding' && game.phase === 'playing')) {
      for (const player of game.players) {
        if (player.id === userId || player.bid === null) continue;
        const earlier = !newStage && previous.players.find(p => p.id === player.id);
        if (earlier && earlier.bid === player.bid) continue;
        this.bidGestures.set(player.id, { count: player.bid, started: now });
        this.dirty = true;
      }
    }
    this.lastGame = game;
    // Keep the existing card meshes and let the deal animation finish between bids.
    if (!reordered && !newStage && game.phase === 'bidding' && previous.phase === 'bidding') return;
    const freshDeal = game.phase === 'bidding' && (newStage || previous.phase === 'lobby');
    if (newStage) {
      const advancing = previous && game.round === previous.round + 1
        && game.match_seed === previous.match_seed && userId === this.userId;
      this.clearTricks(Boolean(advancing));
      this.shuffleUntil = 0;
    }
    this.userId = userId;
    const ownHandKeys = new Set(game.own_hand.map(cardKey));
    const released = new Map<string, ReleasedCard>();
    for (const mesh of this.heldCards.children) {
      const key = cardKey(mesh.userData.ownCard as Card);
      if (!newStage && mesh.visible && !ownHandKeys.has(key)) released.set(key, { from: mesh.getWorldPosition(new THREE.Vector3()), tilt: 1.28 });
    }
    // Hands can change while the last trick is still traveling to the winner.
    this.motions = this.motions.filter(motion => !motion.fromWorld);
    this.actors.forEach(actor => actor.handFan.clear());
    this.heldCards.clear();
    this.pruneOwnMaterials(ownHandKeys);
    const ownIndex = game.players.findIndex(p => p.id === userId);
    const ordered = ownIndex < 0 ? [...game.players] : [...game.players.slice(ownIndex), ...game.players.slice(0, ownIndex)];
    const count = game.players.length || 7;
    this.seatIds = ordered.map(player => player.id);
    this.spectator = ownIndex < 0 && ordered.length > 0;
    this.positionCamera();
    this.setSeatPoints(count);
    const appearanceKey = JSON.stringify([game.match_seed, userId, ordered.map(p => [p.id, p.character])]);
    if (appearanceKey !== this.appearanceKey) {
      this.actors.forEach(actor => actor.dispose?.());
      this.figures.clear();
      this.actors.clear();
      ordered.forEach((player, i) => {
        const own = player.id === userId;
        const actor = buildPlayer(player.id, game.match_seed ?? 0, this.seatPoints[i], own ? null : player.character ?? null, this.invalidate);
        this.actors.set(player.id, actor);
        this.figures.add(actor.figure);
        actor.ready?.then(() => { this.dirty = true; });
      });
      this.appearanceKey = appearanceKey;
    }
    const dealer = game.players[game.dealer_index];
    const dealerSeat = dealer && this.seatPoints[this.seatIds.indexOf(dealer.id)];
    if (dealerSeat && game.phase !== 'lobby') {
      this.deckOrigin.set(dealerSeat.x * .69, TABLE.surface + .002, dealerSeat.z * .44);
      this.deck.rotation.y = Math.atan2(-dealerSeat.x, -dealerSeat.z);
    } else {
      this.deckOrigin.set(-.24, TABLE.surface + .0013, -.13);
      this.deck.rotation.y = 0;
    }
    const deal = game.deal_timing;
    const animateDeal = game.phase === 'bidding' && !this.reducedMotion && Boolean(deal?.throw_ms);
    if (newStage) this.dealStarted = null;
    if (deal && animateDeal && freshDeal) {
      this.dealStarted = this.sceneTime(game, deal.started_at_ms, now);
      this.shuffleStarted = this.dealStarted;
      this.shuffleUntil = this.shuffleStarted + deal.shuffle_ms;
      this.shuffler = dealer?.id ?? null;
    }
    ordered.forEach(player => {
      const isOwn = player.id === userId;
      const parent = isOwn ? this.heldCards : this.actors.get(player.id)!.handFan;
      const hand = isOwn ? game.own_hand : Array.from({ length: Math.min(player.hand_count, 12) }, () => null);
      hand.forEach((card, j) => {
        const mesh = this.makeCard(card);
        const fanIndex = j - (hand.length - 1) / 2;
        const angle = fanIndex * .205;
        const target = isOwn ? this.heldPosition(j, hand.length) :
          new THREE.Vector3(Math.sin(angle) * .031, (Math.cos(angle) - 1) * .031, fanIndex * CARD.fanSpacing);
        const rotation = 0;
        const tilt = Math.PI / 2;
        if (!isOwn) {
          mesh.rotation.order = 'ZYX';
          mesh.rotation.z = -angle;
        }
        if (isOwn) {
          mesh.material = this.ownCardMaterials(card!);
          mesh.material[2].userData.dim.value = blockedInTrick(game, userId, card!) ? 1 : 0;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.rotation.order = 'ZYX';
          mesh.rotation.z = this.heldAngle(j, hand.length);
          mesh.userData.ownCard = card;
          if (j > 0) mesh.add(this.contactShadow());
        }
        mesh.position.copy(target);
        mesh.rotation.set(tilt, rotation, mesh.rotation.z);
        parent.add(mesh);
        const index = game.players.findIndex(p => p.id === player.id);
        const dealOrder = (index - game.dealer_index - 1 + count) % count;
        const sequence = j * count + dealOrder;
        const start = deal ? this.sceneTime(game, deal.started_at_ms, now) + deal.shuffle_ms + sequence * deal.step_ms : 0;
        if (deal && animateDeal && now < start + deal.throw_ms) {
          const from = this.deckOrigin.clone();
          from.y += (51 - sequence) * CARD.thickness;
          mesh.position.copy(parent.worldToLocal(from.clone()));
          mesh.visible = false;
          this.motions.push({
            object: mesh, from, to: target, fromRotation: -.16, toRotation: rotation,
            start, duration: deal.throw_ms, arc: .095,
            fromWorld: true, startTilt: 0, endTilt: tilt,
          });
        }
      });
    });
    if (this.faceDown && (!game.face_down || newStage)) {
      if (!newStage && previous?.face_down) {
        released.set(cardKey(previous.face_down), { from: this.faceDown.position.clone(), tilt: this.faceDown.rotation.x, roll: Math.PI });
      }
      this.scene.remove(this.faceDown);
      this.faceDown = null;
    }
    if (game.face_down && !this.faceDown) {
      const seat = this.seatPoints[this.seatIds.indexOf(userId!)];
      const { position, angle } = this.playPosition(seat, game.current_trick.length);
      const mesh = this.makeCard(game.face_down);
      mesh.rotation.z = Math.PI;
      mesh.position.copy(position);
      mesh.rotation.y = angle;
      this.scene.add(mesh);
      this.faceDown = mesh;
      const origin = released.get(cardKey(game.face_down));
      const duration = this.reducedMotion ? 0 : this.animationMs(350);
      if (origin && duration) {
        mesh.position.copy(origin.from);
        mesh.rotation.x = origin.tilt;
        this.motions.push({ object: mesh, from: origin.from, to: position, fromRotation: 0, toRotation: angle,
          start: now, duration, arc: .06, startTilt: origin.tilt, endTilt: 0 });
      }
    }
    const lastCard = game.last_trick?.cards.at(-1);
    const previousLastCard = previous?.last_trick?.cards.at(-1);
    const scheduled = game.last_trick?.collect_at_ms && (game.last_trick.sweep_ms ?? 0) > 0;
    const stillCollecting = scheduled && (game.last_trick!.collect_at_ms! + game.last_trick!.sweep_ms!) > game.clock_ms;
    if (game.last_trick && lastCard && (!newStage || stillCollecting) && this.animationMs(900) > 0
        && (!previousLastCard || cardKey(lastCard.card) !== cardKey(previousLastCard.card))) {
      this.collectTrick(game.last_trick, game.round, now, released);
    }
    if (game.last_trick) this.bidGestures.clear();
    this.showTableCards(game.current_trick, now, !newStage && !this.reducedMotion, released);
    this.updateWonPiles();
    this.syncRoundReaction(game, previous, now);
    this.dirty = true;
  }

  private syncRoundReaction(game: Game, previous: Game | null, now: number): void {
    const context = `${game.match_seed ?? 'lobby'}:${this.userId ?? 'spectator'}`;
    if (context !== this.reactionContext) {
      this.reactionContext = context;
      this.seenResults.clear();
      this.roundReaction = null;
    }
    if (game.phase !== 'round_complete' && game.phase !== 'finished') this.roundReaction = null;
    const result = game.history.at(-1);
    if (!result || result.round !== game.round || this.seenResults.has(result.round)) return;
    this.seenResults.add(result.round);
    // Animate each stage result once.
    const observedStage = previous && previous.match_seed === game.match_seed && previous.round === result.round
      && previous.players.length > 0 && !previous.history.some(item => item.round === result.round);
    if (!observedStage || (game.phase !== 'round_complete' && game.phase !== 'finished')) return;

    const lastTrick = game.last_trick;
    const collectedAt = lastTrick?.collect_at_ms
      ? lastTrick.collect_at_ms + (lastTrick.sweep_ms ?? 0)
      : game.clock_ms;
    const start = this.sceneTime(game, collectedAt, now);
    const availableEnd = this.sceneTime(game, game.ready_at_ms, now);
    const duration = Math.max(0, Math.min(availableEnd - start, this.animationMs(1800)));
    const staticPose = this.reducedMotion || !this.animationMs(120) || duration === 0;
    if (!staticPose && now >= start + duration) return;
    this.roundReaction = {
      round: result.round,
      start: this.reducedMotion ? now : start,
      end: staticPose ? Infinity : start + duration,
      static: staticPose,
      // A zero-point miss is still a miss. Only the official bet/trick match
      // decides the expression; never infer a win from positive/zero points.
      results: new Map(result.results.map(player => [player.player_id, player.bid === player.tricks])),
    };
  }

  private playerReaction(id: string, now: number): PlayerReaction | undefined {
    const reaction = this.roundReaction;
    if (!reaction || now < reaction.start || now >= reaction.end || !reaction.results.has(id)) return;
    if (reaction.static) return { hit: reaction.results.get(id)!, progress: .5, amount: .64, moving: false };
    const progress = THREE.MathUtils.clamp((now - reaction.start) / (reaction.end - reaction.start), 0, 1);
    const amount = Math.min(THREE.MathUtils.smoothstep(progress, 0, .18), 1 - THREE.MathUtils.smoothstep(progress, .73, 1));
    return { hit: reaction.results.get(id)!, progress, amount, moving: true };
  }

  private heldPosition(index: number, count: number): THREE.Vector3 {
    const depth = .335;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * depth;
    const offset = index - (count - 1) / 2;
    const angle = this.heldAngle(index, count);
    // Arc about the lower grip: a nested, gently curved horizontal fan. Each
    // successive card sits closer to the eye, so left paper stays under right.
    return new THREE.Vector3(-Math.sin(angle) * .25, -halfHeight * .65 + (Math.cos(angle) - 1) * .25, -depth + offset * .00115);
  }

  private heldAngle(index: number, count: number): number {
    if (count < 2) return 0;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * .335;
    const available = Math.max(.025, halfHeight * this.camera.aspect * .93 - .045);
    const halfAngle = Math.min((count - 1) * .061, .37, Math.asin(Math.min(.99, available / .25)));
    return -(index - (count - 1) / 2) * halfAngle * 2 / (count - 1);
  }

  private clearTricks(keepCollections: boolean): void {
    for (const mesh of this.tableCards.values()) this.scene.remove(mesh);
    this.tableCards.clear();
    if (!keepCollections) {
      for (const collection of this.collections) {
        for (const { mesh } of collection.cards) this.scene.remove(mesh);
      }
      this.collections = [];
    }
    this.wonPiles.clear();
    this.pileKey = '';
    this.motions = this.motions.filter(motion => motion.object.parent === this.scene);
  }

  private playPosition(seat: THREE.Vector3, index: number) {
    return {
      position: new THREE.Vector3(seat.x * .28, TABLE.surface + .0015 + index * .00065, seat.z * .245 - .027),
      angle: -seat.x * .16,
    };
  }

  private showTableCards(trick: PlayedCard[], now: number, animate: boolean, released: Map<string, ReleasedCard>): void {
    const keys = new Set(trick.map(play => cardKey(play.card)));
    for (const [key, mesh] of this.tableCards) {
      if (keys.has(key)) continue;
      this.scene.remove(mesh);
      this.tableCards.delete(key);
    }
    trick.forEach((play, i) => {
      const key = cardKey(play.card);
      if (this.tableCards.has(key)) return;
      this.bidGestures.delete(play.player_id);
      const mesh = this.makeCard(play.card);
      mesh.userData.publicCard = play.card;
      const seat = this.seatPoints[this.seatIds.indexOf(play.player_id)] ?? new THREE.Vector3();
      const { position: to, angle } = this.playPosition(seat, i);
      mesh.position.copy(to);
      mesh.rotation.y = angle;
      this.scene.add(mesh);
      this.tableCards.set(key, mesh);
      const duration = this.animationMs(420);
      // The upright copy shows the public face from either side as it turns.
      const faces = [...this.cardMaterials(play.card)];
      faces[3] = faces[2];
      const preview = new THREE.Mesh(this.cardGeometry, faces);
      preview.userData.publicCard = play.card;
      preview.userData.arrives = now + (animate ? duration : 0);
      preview.rotation.order = 'YXZ';
      preview.visible = false;
      this.scene.add(preview);
      this.publicPreviews.set(mesh, preview);
      if (animate && duration > 0) {
        const held = released.get(key);
        const from = held?.from ?? this.actors.get(play.player_id)!.handFan.getWorldPosition(new THREE.Vector3());
        mesh.position.copy(from);
        mesh.rotation.x = held?.tilt ?? 1.28;
        mesh.rotation.z = held?.roll ?? 0;
        this.motions.push({
          object: mesh, from, to, fromRotation: 0, toRotation: mesh.rotation.y, start: now, duration, arc: .06,
          startTilt: mesh.rotation.x, endTilt: 0, startRoll: held?.roll, playerId: play.player_id,
        });
      }
    });
  }

  private updatePublicPreviews(now: number, animate: boolean): void {
    const collecting = new Set(this.collections.filter(c => now >= c.gatherAt).flatMap(c => c.cards.map(card => card.mesh)));
    for (const [source, preview] of this.publicPreviews) {
      if (!source.parent || collecting.has(source)) {
        this.scene.remove(preview);
        this.publicPreviews.delete(source);
        continue;
      }
      const elapsed = now - preview.userData.arrives;
      preview.visible = elapsed >= 0;
      if (!preview.visible) continue;
      const time = animate ? elapsed * .001 * (this.lastGame?.pace?.speed_percent ?? defaultPace.speed_percent) / 100 : 0;
      const { x, z } = source.position;
      const scale = THREE.MathUtils.clamp(this.camera.position.distanceTo(source.position) * 1.68, 1.28, 2.16);
      preview.scale.setScalar(scale * (animate ? .8 + .2 * THREE.MathUtils.smoothstep(elapsed, 0, 180) : 1));
      preview.position.set(x * 1.08, TABLE.surface + .12 - z * .16 + Math.sin(time * 1.55) * .013, z * 1.06);
      preview.rotation.set(Math.PI / 2 - .05, time * .55, .025, 'YXZ');
    }
  }

  private pileLayout(trick: TrickResult, slot: number) {
    const seat = this.seatPoints[this.seatIds.indexOf(trick.winner_id)];
    const sideSeat = Math.abs(seat.x) > 1.2;
    const facing = sideSeat ? Math.sign(seat.x) * Math.PI / 2 : seat.z < 0 ? Math.PI : 0;
    // Four packets along the rail, leaving the middle free for the deck and hand.
    // The next three sit one full card length further in on the felt.
    const across = [-.206, -.104, .104, .206, -.11, 0, .11][slot];
    const inset = slot < 4 ? .128 : .25;
    const origin = sideSeat
      ? new THREE.Vector3(Math.sign(seat.x) * (TABLE.width / 2 - inset), TABLE.surface + .001, -Math.sign(seat.x) * across)
      : new THREE.Vector3(seat.x * .94 + Math.sign(seat.z) * across, TABLE.surface + .001, Math.sign(seat.z) * (TABLE.depth / 2 - inset));
    const cards = trick.cards.map(({ card }, i) => {
      const wiggle = i * 2.4 + slot;
      const offset = new THREE.Vector3(Math.sin(wiggle) * .005, i * .00085, Math.cos(wiggle) * .004);
      const angle = facing + Math.sin(wiggle + .55) * .11;
      return { card, offset, angle };
    });
    return { origin, cards };
  }

  private collectTrick(trick: NonNullable<Game['last_trick']>, round: number, now: number, released: Map<string, ReleasedCard>): void {
    this.showTableCards(trick.cards, now, !this.reducedMotion, released);
    const slot = (this.lastGame?.won_tricks ?? []).filter(won => won.winner_id === trick.winner_id).length;
    const layout = this.pileLayout(trick, Math.max(0, slot - 1));
    const cards = layout.cards.map(({ card, offset, angle }) => {
      const key = cardKey(card);
      const mesh = this.tableCards.get(key)!;
      this.tableCards.delete(key);
      return { mesh, offset, angle };
    });
    const meshes = new Set<THREE.Object3D>(cards.map(({ mesh }) => mesh));
    const landingTime = Math.max(now, ...this.motions.filter(m => meshes.has(m.object)).map(m => m.start + m.duration));
    this.collections.push({
      winnerId: trick.winner_id,
      key: trickKey(trick),
      round,
      gatherAt: trick.collect_at_ms && this.lastGame ? Math.max(landingTime, this.sceneTime(this.lastGame, trick.collect_at_ms, now)) : landingTime + this.animationMs(650),
      duration: this.reducedMotion ? 0 : trick.sweep_ms || this.animationMs(900),
      destination: layout.origin,
      cards,
    });
  }

  private animateCollections(now: number): void {
    const count = this.collections.length;
    this.collections = this.collections.filter(collection => {
      if (now < collection.gatherAt) return true;
      const time = now - collection.gatherAt;
      if (time >= collection.duration) {
        for (const { mesh } of collection.cards) this.scene.remove(mesh);
        return false;
      }
      const gatherDuration = collection.duration * .37;
      const gather = easeOut(Math.min(1, time / gatherDuration));
      const slide = THREE.MathUtils.smoothstep(time, gatherDuration, collection.duration);
      const center = gatherCenter.clone().lerp(collection.destination, slide);
      center.y += Math.sin(slide * Math.PI) * .041;
      for (const card of collection.cards) {
        card.from ??= card.mesh.position.clone();
        card.fromAngle ??= card.mesh.rotation.y;
        const target = center.clone().add(card.offset);
        card.mesh.position.lerpVectors(card.from, target, gather);
        const turn = card.angle - card.fromAngle;
        card.mesh.rotation.set(0, card.fromAngle + Math.atan2(Math.sin(turn), Math.cos(turn)) * gather, 0);
      }
      return true;
    });
    if (this.collections.length !== count) this.updateWonPiles();
  }

  private updateWonPiles(): void {
    const game = this.lastGame;
    const won = game?.won_tricks?.length ? game.won_tricks : game?.last_trick ? [game.last_trick] : [];
    const moving = new Set(this.collections.filter(c => c.round === game?.round).map(c => c.key));
    const key = won.map(t => moving.has(trickKey(t)) ? 'moving' : trickKey(t)).join('|');
    if (key === this.pileKey) return;
    this.pileKey = key;
    this.wonPiles.clear();
    const collected = new Map<string, number>();
    for (const trick of won) {
      const slot = collected.get(trick.winner_id) ?? 0;
      collected.set(trick.winner_id, slot + 1);
      if (moving.has(trickKey(trick))) continue;
      const layout = this.pileLayout(trick, slot);
      const packet = new THREE.Group();
      packet.position.copy(layout.origin);
      this.wonPiles.add(packet);
      for (const { card, offset, angle } of layout.cards) {
        const mesh = this.makeCard(card);
        mesh.userData.publicCard = card;
        mesh.position.copy(offset);
        mesh.rotation.y = angle;
        packet.add(mesh);
      }
    }
  }

  private positionCamera(): void {
    this.camera.position.set(0, this.spectator ? 1.42 : SEATED_EYE, this.spectator ? 1.40 : .91);
    this.walls.positionCamera();
  }

  private startLook = (event: PointerEvent): void => {
    if (event.button !== 0 || this.pointerDrag) return;
    if (event.target instanceof Element && event.target.closest('[data-wall]')) {
      // Keyboard activation remains native. For pointer input, only the
      // transparent opening in the rendered scene exposes a wall control.
      const gl = this.renderer.getContext();
      const rect = this.container.getBoundingClientRect();
      const x = Math.floor((event.clientX - rect.left) * gl.drawingBufferWidth / rect.width);
      const y = gl.drawingBufferHeight - 1 - Math.floor((event.clientY - rect.top) * gl.drawingBufferHeight / rect.height);
      const pixel = new Uint8Array(4);
      this.renderer.render(this.scene, this.camera);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (pixel[3] < 128) return;
      event.preventDefault();
      event.stopPropagation();
    }
    this.pointerDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moving: false, card: this.pick(event)?.userData.ownCard ?? null };
    this.container.setPointerCapture(event.pointerId);
  };

  private moveLook = (event: PointerEvent): void => {
    const drag = this.pointerDrag;
    if (!drag || drag.id !== event.pointerId) {
      this.container.style.cursor = this.pick(event) ? 'pointer' : 'grab';
      return;
    }
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
    drag.moving = true;
    this.container.style.cursor = 'grabbing';
    if (drag.card) return;
    this.walls.pan(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
  };

  private endLook = (event: PointerEvent): void => {
    const drag = this.pointerDrag;
    if (!drag || drag.id !== event.pointerId) return;
    this.pointerDrag = null;
    this.container.style.cursor = 'grab';
    const picked = this.pick(event);
    if (drag.moving) {
      const target = picked?.userData.ownCard as Card | undefined;
      if (drag.card && target && cardKey(drag.card) !== cardKey(target)) this.onReorder(drag.card, target);
      return;
    }
    if (picked?.userData.ownCard) this.onCard(picked.userData.ownCard as Card);
    else if (picked?.userData.publicCard) this.onInspect?.(picked.userData.publicCard as Card);
  };

  private pick(event: PointerEvent): THREE.Object3D | undefined {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateWorldMatrix(true, true);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const publicCards = [...this.publicPreviews.values(), ...this.publicPreviews.keys(), ...this.wonPiles.children.flatMap(p => p.children)];
    const candidates = [...this.heldCards.children, ...publicCards];
    if (this.faceDown) candidates.push(this.faceDown);
    for (const card of candidates) card.updateWorldMatrix(true, false);
    return this.raycaster.intersectObjects(candidates.filter(card => card.visible && card.parent), false)[0]?.object;
  }

  setPendingCard(key: string | null): void {
    if (this.pendingCard === key) return;
    this.pendingCard = key;
    this.dirty = true;
  }

  private updateHeldCards(): void {
    const count = this.heldCards.children.length;
    const flying = new Set(this.motions.filter(motion => motion.object.parent === this.heldCards).map(motion => motion.object));
    this.heldCards.children.forEach((mesh, index) => {
      if (!mesh.visible || flying.has(mesh)) return;
      const card = mesh.userData.ownCard as Card;
      const lifted = cardKey(card) === this.pendingCard ? .021 : 0;
      const target = this.heldPosition(index, count).y + lifted;
      const delta = target - mesh.position.y;
      const duration = this.reducedMotion ? 0 : this.animationMs(160);
      mesh.position.y = !duration || Math.abs(delta) < .0004
        ? target
        : mesh.position.y + delta * (1 - Math.exp(-64 / duration));
      if (mesh.position.y !== target) this.dirty = true;
    });
  }

  private posePlayers(now: number, animate: boolean): void {
    const progress = this.shuffleUntil > now && this.shuffleUntil > this.shuffleStarted
      ? THREE.MathUtils.clamp((now - this.shuffleStarted) / (this.shuffleUntil - this.shuffleStarted), 0, 1)
      : 1;
    const envelope = Math.sin(progress * Math.PI);
    const pulse = Math.sin(progress * Math.PI * 6);
    const width = envelope * (.022 + .036 * Math.abs(pulse));
    const game = this.lastGame;
    const dealt = game && game.phase !== 'lobby' ? game.cards_per_player * game.players.length : 0;
    let layers = 52 - dealt;
    let putAway = 1;
    const deal = game?.deal_timing;
    if (animate && this.dealStarted !== null && deal) {
      const elapsed = now - this.dealStarted - deal.shuffle_ms;
      const launched = elapsed < 0 ? 0 : Math.min(dealt, deal.step_ms ? 1 + Math.floor(elapsed / deal.step_ms) : dealt);
      layers = 52 - launched;
      const lastLaunch = (dealt - 1) * deal.step_ms;
      putAway = THREE.MathUtils.smoothstep(elapsed, lastLaunch, lastLaunch + Math.max(1, deal.throw_ms));
      if (putAway === 1) this.dealStarted = null;
    }
    this.deck.position.lerpVectors(this.deckOrigin, stockCorner, putAway);
    this.deck.position.y += Math.sin(putAway * Math.PI) * .045;
    this.deck.position.y += envelope * .085;
    this.deck.rotation.x = envelope * .18 * pulse;
    const shuffling = progress < 1;
    if (shuffling || this.deckWasShuffling || this.deckLayers.count !== layers) {
      this.deckLayers.count = layers;
      for (let index = 0; index < layers; index++) {
        const side = index % 2 ? 1 : -1;
        const stagger = Math.sin(progress * Math.PI * 12 - index * .09);
        this.deckTransform.position.set(side * width, index * CARD.thickness + envelope * stagger * .006, envelope * side * .009);
        this.deckTransform.rotation.set(-side * .23 * envelope, -.16 + side * .27 * envelope + Math.sin(index) * .012, side * .19 * envelope);
        this.deckTransform.updateMatrix();
        this.deckLayers.setMatrixAt(index, this.deckTransform.matrix);
      }
      this.deckLayers.instanceMatrix.needsUpdate = true;
      this.deckWasShuffling = shuffling;
    }
    this.deck.updateWorldMatrix(true, true);
    const packets: [THREE.Vector3, THREE.Vector3] | undefined = progress < 1 && animate
      ? [-1, 1].map(side => this.deck.localToWorld(new THREE.Vector3(side * width, .009, side * .009))) as [THREE.Vector3, THREE.Vector3]
      : undefined;
    if (progress === 1) this.shuffleUntil = 0;

    for (const [id, actor] of this.actors) {
      const motion = animate ? this.motions.find(item => item.playerId === id && item.start <= now) : undefined;
      const gesture = this.bidGestures.get(id);
      const elapsed = gesture ? now - gesture.started : 0;
      if (elapsed >= bidGestureMs) this.bidGestures.delete(id);
      const bid = gesture && elapsed < bidGestureMs ? {
        count: gesture.count,
        lift: animate ? THREE.MathUtils.smoothstep(Math.min(elapsed, bidGestureMs - elapsed), 0, 220) : 1,
      } : undefined;
      actor.pose(
        animate ? now * (this.lastGame?.pace?.speed_percent ?? defaultPace.speed_percent) / 100 : 0,
        this.lastGame?.turn_player_id === id,
        id === this.shuffler ? packets : undefined,
        motion?.object.position,
        this.playerReaction(id, now),
        bid,
      );
    }
  }

  private frame = (): void => {
    const now = performance.now();
    const animate = !this.reducedMotion && this.animationMs(120) > 0;
    if (!this.dirty && !this.motions.length && !this.collections.length && !this.shuffleUntil && !this.bidGestures.size && !(animate && this.actors.size)) return;
    const movingCards = Boolean(this.motions.length || this.collections.length || this.shuffleUntil);
    if (!this.dirty && now - this.lastFrame < (movingCards ? 32 : 50)) return;
    if (this.dirty || now - this.lastShadowUpdate > (movingCards ? 110 : 320)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadowUpdate = now;
    }
    this.lastFrame = now;
    this.dirty = false;
    this.motions = this.motions.filter(m => {
      if (!m.object.parent) return false;
      if (now < m.start) return true;
      m.object.visible = true;
      const t = Math.max(0, Math.min(1, (now - m.start) / m.duration));
      const ease = easeOut(t);
      const from = m.fromWorld ? m.object.parent.worldToLocal(m.from.clone()) : m.from;
      m.object.position.lerpVectors(from, m.to, ease);
      m.object.position.y += Math.sin((m.startRoll ? ease : t) * Math.PI) * m.arc;
      if (m.startRoll !== undefined) m.object.rotation.z = m.startRoll * (1 - ease);
      m.object.rotation.y = m.fromRotation + (m.toRotation - m.fromRotation) * ease;
      if (m.startTilt !== undefined && m.endTilt !== undefined) {
        m.object.rotation.x = THREE.MathUtils.lerp(m.startTilt, m.endTilt, ease);
      }
      return t < 1;
    });
    if (this.collections.length) this.animateCollections(now);
    this.updatePublicPreviews(now, animate);
    this.posePlayers(now, animate);
    this.updateHeldCards();
    this.renderer.render(this.scene, this.camera);
  };

  private resize(): void {
    this.width = Math.max(this.container.clientWidth, 1);
    this.height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(this.width, this.height);
    this.walls.resize(this.width, this.height);
    this.heldCards.position.x = this.camera.aspect < .8 ? .042 : 0;
    this.heldCards.children.forEach((mesh, i, cards) => {
      const target = this.heldPosition(i, cards.length);
      mesh.rotation.z = this.heldAngle(i, cards.length);
      const motion = this.motions.find(item => item.object === mesh);
      if (motion) motion.to.copy(target);
      else mesh.position.copy(target);
    });
    this.dirty = true;
  }

  dispose(): void {
    this.actors.forEach(actor => actor.dispose?.());
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.walls.dispose();
    this.renderer.dispose();
    this.cardGeometry.dispose();
    this.deckLayers.dispose();
    this.materials.forEach(materials => new Set(materials).forEach(m => m.dispose()));
    this.artTextures.forEach(texture => texture.dispose());
    this.pruneOwnMaterials(new Set());
    this.contactGeometry.dispose();
    this.contactMaterial?.map?.dispose();
    this.contactMaterial?.dispose();
  }
}
