use crate::error::{ApiError, Result};
use axum::http::StatusCode;
use rand::{Rng, rngs::OsRng, seq::SliceRandom};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Suit {
    Clubs,
    Diamonds,
    Hearts,
    Spades,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub suit: Suit,
    pub rank: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Lobby,
    Bidding,
    Playing,
    RoundComplete,
    Finished,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Player {
    pub id: String,
    pub name: String,
    pub score: i32,
    pub bid: Option<u8>,
    pub tricks: u8,
    pub hand: Vec<Card>,
    #[serde(default)]
    pub is_bot: bool,
    #[serde(default)]
    pub bot_level: Option<BotLevel>,
    #[serde(default)]
    pub(crate) void_suits: Vec<Suit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayedCard {
    pub player_id: String,
    pub card: Card,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrickResult {
    pub cards: Vec<PlayedCard>,
    pub winner_id: String,
    #[serde(default)]
    pub collect_at_ms: i64,
    #[serde(default)]
    pub sweep_ms: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pace {
    pub speed_percent: u32,
    pub collect_pause_ms: u32,
    pub next_trick_pause_ms: u32,
    pub next_stage_pause_ms: u32,
    pub bot_min_ms: u32,
    pub bot_max_ms: u32,
    // Old SQLite snapshots and clients can still supply the former manual-advance setting.
    #[serde(default, rename = "auto_next_stage", skip_serializing)]
    _legacy_auto_next_stage: Option<bool>,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            speed_percent: 85,
            collect_pause_ms: 650,
            next_trick_pause_ms: 480,
            next_stage_pause_ms: 1_800,
            bot_min_ms: 650,
            bot_max_ms: 1_500,
            _legacy_auto_next_stage: None,
        }
    }
}

impl Pace {
    pub fn validate(self) -> Result<()> {
        if self.speed_percent != 0 && !(50..=300).contains(&self.speed_percent) {
            return Err(ApiError::bad(
                "invalid_pace",
                "Escolha uma velocidade entre 50% e 300%, ou instantânea.",
            ));
        }
        if self.collect_pause_ms > 10_000
            || self.next_trick_pause_ms > 10_000
            || self.next_stage_pause_ms > 20_000
            || self.bot_min_ms > self.bot_max_ms
            || self.bot_max_ms > 10_000
        {
            return Err(ApiError::bad(
                "invalid_pace",
                "Confira os tempos e se a espera mínima das jogadas é menor ou igual à máxima.",
            ));
        }
        Ok(())
    }

    pub fn scaled(self, milliseconds: u32) -> u32 {
        if self.speed_percent == 0 {
            0
        } else {
            milliseconds * 100 / self.speed_percent
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct DealTiming {
    pub started_at_ms: i64,
    pub shuffle_ms: u32,
    pub step_ms: u32,
    pub throw_ms: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerResult {
    pub player_id: String,
    pub bid: u8,
    pub tricks: u8,
    pub points: i32,
    pub total: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoundResult {
    pub round: u16,
    pub cards_per_player: u8,
    pub results: Vec<PlayerResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Game {
    pub revision: u64,
    pub phase: Phase,
    pub players: Vec<Player>,
    pub round: u16,
    pub cards_per_player: u8,
    pub max_cards: u8,
    pub dealer_index: usize,
    pub turn_index: Option<usize>,
    pub current_trick: Vec<PlayedCard>,
    pub last_trick: Option<TrickResult>,
    pub history: Vec<RoundResult>,
    #[serde(default)]
    pub cards_seen: Vec<Card>,
    #[serde(default)]
    pub trick_starter_index: usize,
    #[serde(default)]
    pub match_seed: Option<u32>,
    #[serde(default)]
    random_bots: bool,
    #[serde(default)]
    pub pace: Pace,
    #[serde(default)]
    pub ready_at_ms: i64,
    #[serde(default)]
    pub deal_timing: Option<DealTiming>,
    #[serde(default)]
    pub won_tricks: Vec<TrickResult>,
}

impl Default for Game {
    fn default() -> Self {
        Self {
            revision: 0,
            phase: Phase::Lobby,
            players: vec![],
            round: 0,
            cards_per_player: 0,
            max_cards: 7,
            dealer_index: 0,
            turn_index: None,
            current_trick: vec![],
            last_trick: None,
            history: vec![],
            cards_seen: vec![],
            trick_starter_index: 0,
            match_seed: None,
            random_bots: false,
            pace: Pace::default(),
            ready_at_ms: 0,
            deal_timing: None,
            won_tricks: vec![],
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PublicPlayer {
    pub id: String,
    pub name: String,
    pub score: i32,
    pub bid: Option<u8>,
    pub tricks: u8,
    pub hand_count: usize,
    pub is_bot: bool,
    pub bot_level: Option<BotLevel>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OpponentProbability {
    pub player_id: String,
    pub probability: f64,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct CardProbability {
    pub card: Card,
    pub probability: f64,
    pub opponents: Vec<OpponentProbability>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GameView {
    pub mode: String,
    pub revision: u64,
    pub phase: Phase,
    pub players: Vec<PublicPlayer>,
    pub round: u16,
    pub cards_per_player: u8,
    pub max_cards: u8,
    pub dealer_index: usize,
    pub turn_player_id: Option<String>,
    pub lead_suit: Option<Suit>,
    pub current_trick: Vec<PlayedCard>,
    pub last_trick: Option<TrickResult>,
    pub own_hand: Vec<Card>,
    pub legal_cards: Vec<Card>,
    pub history: Vec<RoundResult>,
    pub cards_seen: Vec<Card>,
    pub card_probabilities: Vec<CardProbability>,
    pub winners: Vec<String>,
    pub match_seed: Option<u32>,
    pub pace: Pace,
    pub ready_at_ms: i64,
    pub server_now_ms: i64,
    pub deal_timing: Option<DealTiming>,
    pub won_tricks: Vec<TrickResult>,
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn score(bid: u8, tricks: u8) -> i32 {
    if bid == tricks {
        10 + i32::from(bid)
    } else {
        -i32::from(bid)
    }
}

pub fn deck() -> Vec<Card> {
    [Suit::Clubs, Suit::Diamonds, Suit::Hearts, Suit::Spades]
        .into_iter()
        .flat_map(|suit| (1..=13).map(move |rank| Card { suit, rank }))
        .collect()
}

impl Card {
    pub(crate) fn rank_strength(self) -> u8 {
        if self.rank == 1 { 14 } else { self.rank }
    }
}

pub(crate) fn card_strength(card: Card, lead: Suit) -> (u8, u8) {
    let priority = if card.suit == Suit::Diamonds {
        2
    } else if card.suit == lead {
        1
    } else {
        0
    };
    (priority, card.rank_strength())
}

#[derive(Clone, Copy)]
pub enum BotAction {
    Bid(u8),
    Play(Card),
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BotLevel {
    Nutella,
    Raiz,
    #[default]
    Cuiudo,
    Bagual,
    Gaucho,
    Joana,
}

const REGULAR_BOT_LEVELS: [BotLevel; 5] = [
    BotLevel::Nutella,
    BotLevel::Raiz,
    BotLevel::Cuiudo,
    BotLevel::Bagual,
    BotLevel::Gaucho,
];

impl Game {
    pub fn automatic_seat(&self) -> Option<usize> {
        let seat = self.turn_index?;
        match self.phase {
            Phase::Playing | Phase::Bidding if self.players[seat].is_bot => Some(seat),
            _ => None,
        }
    }

    pub fn automatic_action(&self) -> Option<(String, BotAction)> {
        let index = self.automatic_seat()?;
        let player = &self.players[index];
        let action = crate::bots::decide(self, index, player.bot_level.unwrap_or_default())?;
        Some((player.id.clone(), action))
    }

    pub fn view(&self, user_id: &str) -> GameView {
        let own_hand = self
            .players
            .iter()
            .find(|p| p.id == user_id)
            .map(|p| p.hand.clone())
            .unwrap_or_default();
        let lead_suit = self.current_trick.first().map(|p| p.card.suit);
        let is_turn = self
            .turn_index
            .is_some_and(|i| self.players[i].id == user_id);
        let legal_cards = if self.phase == Phase::Playing && is_turn {
            match lead_suit {
                Some(suit) if own_hand.iter().any(|c| c.suit == suit) => own_hand
                    .iter()
                    .copied()
                    .filter(|c| c.suit == suit)
                    .collect(),
                _ => own_hand.clone(),
            }
        } else {
            vec![]
        };
        let known: HashSet<Card> = own_hand
            .iter()
            .chain(self.cards_seen.iter())
            .copied()
            .collect();
        let unknown = 52usize.saturating_sub(known.len());
        let card_probabilities = deck()
            .into_iter()
            .map(|card| {
                let unseen = !known.contains(&card) && unknown > 0;
                let opponents: Vec<_> = self
                    .players
                    .iter()
                    .filter(|p| p.id != user_id)
                    .map(|p| OpponentProbability {
                        player_id: p.id.clone(),
                        probability: if unseen {
                            p.hand.len() as f64 / unknown as f64
                        } else {
                            0.0
                        },
                    })
                    .collect();
                let probability = opponents
                    .iter()
                    .map(|p| p.probability)
                    .sum::<f64>()
                    .min(1.0);
                CardProbability {
                    card,
                    probability,
                    opponents,
                }
            })
            .collect();
        let winners = if self.phase == Phase::Finished {
            let maximum = self.players.iter().map(|p| p.score).max();
            self.players
                .iter()
                .filter(|p| Some(p.score) == maximum)
                .map(|p| p.id.clone())
                .collect()
        } else {
            vec![]
        };
        GameView {
            mode: if self.players.iter().any(|p| p.is_bot) {
                "bots"
            } else {
                "multiplayer"
            }
            .into(),
            revision: self.revision,
            phase: self.phase,
            players: self
                .players
                .iter()
                .map(|p| PublicPlayer {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    score: p.score,
                    bid: p.bid,
                    tricks: p.tricks,
                    hand_count: p.hand.len(),
                    is_bot: p.is_bot,
                    bot_level: if p.is_bot && !(self.random_bots && self.phase == Phase::Lobby) {
                        Some(p.bot_level.unwrap_or_default())
                    } else {
                        p.bot_level
                    },
                })
                .collect(),
            round: self.round,
            cards_per_player: self.cards_per_player,
            max_cards: self.max_cards,
            dealer_index: self.dealer_index,
            turn_player_id: self.turn_index.map(|i| self.players[i].id.clone()),
            lead_suit,
            current_trick: self.current_trick.clone(),
            last_trick: self.last_trick.clone(),
            own_hand,
            legal_cards,
            history: self.history.clone(),
            cards_seen: self.cards_seen.clone(),
            card_probabilities,
            winners,
            match_seed: self.match_seed,
            pace: self.pace,
            ready_at_ms: self.ready_at_ms,
            server_now_ms: now_ms(),
            deal_timing: self.deal_timing,
            won_tricks: self.won_tricks.clone(),
        }
    }

    pub fn configure(
        &mut self,
        players: Vec<(String, String)>,
        max_cards: Option<u8>,
    ) -> Result<()> {
        self.require_phase(Phase::Lobby)?;
        if !(2..=7).contains(&players.len()) {
            return Err(ApiError::bad(
                "invalid_player_count",
                "Escolha de 2 a 7 jogadores, contando com você.",
            ));
        }
        if players
            .iter()
            .map(|(id, _)| id)
            .collect::<HashSet<_>>()
            .len()
            != players.len()
        {
            return Err(ApiError::bad(
                "duplicate_player",
                "Um jogador não pode ocupar duas vagas.",
            ));
        }
        if max_cards.is_some_and(|m| m != 7) {
            return Err(ApiError::bad(
                "invalid_max_cards",
                "Os ciclos vão de 1 a 7 cartas e voltam até 1.",
            ));
        }
        self.players = players
            .into_iter()
            .map(|(id, name)| Player {
                id,
                name,
                score: 0,
                bid: None,
                tricks: 0,
                hand: vec![],
                is_bot: false,
                bot_level: None,
                void_suits: vec![],
            })
            .collect();
        self.max_cards = 7;
        self.random_bots = false;
        Ok(())
    }

    pub fn configure_bots(
        &mut self,
        user_id: String,
        name: String,
        bot_count: u8,
        level: Option<BotLevel>,
        joana: bool,
    ) -> Result<()> {
        if !(1..=6).contains(&bot_count) {
            return Err(ApiError::bad(
                "invalid_bot_count",
                "Escolha de 1 a 6 bots; a mesa comporta 7 jogadores com você.",
            ));
        }
        let mut names = ["Sophia", "Nina", "Laura", "Georgia", "Eduardo", "Francisco"];
        names.shuffle(&mut OsRng);
        let mut players = vec![(user_id, name)];
        for i in 0..usize::from(bot_count) {
            let nico_seat = i + 1 == usize::from(bot_count);
            if nico_seat && joana {
                players.push(("bot-joana".into(), "Joana".into()));
            } else {
                let name = if nico_seat { "Nico" } else { names[i] };
                players.push((format!("bot-{i}"), format!("{name} · Bot")));
            }
        }
        self.configure(players, None)?;
        self.random_bots = level.is_none();
        for p in self.players.iter_mut().skip(1) {
            p.is_bot = true;
            p.bot_level = if p.id == "bot-joana" {
                Some(BotLevel::Joana)
            } else {
                level
            };
        }
        Ok(())
    }

    fn counterclockwise(&self, index: usize) -> usize {
        (index + 1) % self.players.len()
    }

    pub fn start(&mut self, joana_available: bool) -> Result<()> {
        self.require_phase(Phase::Lobby)?;
        if self.players.len() < 2 {
            return Err(ApiError::bad(
                "players_required",
                "Configure pelo menos dois jogadores antes de começar.",
            ));
        }
        let joana_seated = self
            .players
            .iter()
            .any(|p| p.bot_level == Some(BotLevel::Joana));
        if joana_seated && !joana_available {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "bot_locked",
                "O prazo da Joana acabou. Reative na TV ou escolha outros bots.",
            ));
        }
        let mut rng = OsRng;
        if self.random_bots {
            self.draw_bot_levels(joana_available && !joana_seated, &mut rng);
        }
        self.round = 1;
        self.dealer_index = 0;
        self.match_seed = Some(rand::RngCore::next_u32(&mut rng));
        self.deal_round(&mut rng);
        Ok(())
    }

    fn draw_bot_levels(&mut self, include_joana_in_draw: bool, rng: &mut impl Rng) {
        let mut pool = REGULAR_BOT_LEVELS.to_vec();
        if include_joana_in_draw {
            pool.push(BotLevel::Joana);
        }
        for player in self
            .players
            .iter_mut()
            .filter(|p| p.is_bot && p.bot_level != Some(BotLevel::Joana))
        {
            let levels = if player.name == "Nico · Bot" {
                pool.as_slice()
            } else {
                &REGULAR_BOT_LEVELS[..]
            };
            let level = *levels
                .choose(rng)
                .expect("the regular levels are always available");
            player.bot_level = Some(level);
            if level == BotLevel::Joana {
                player.name = "Joana".into();
                pool.pop();
            }
        }
    }

    fn deal_round<R: Rng + ?Sized>(&mut self, rng: &mut R) {
        let r = self.round as u8;
        self.cards_per_player = if r <= self.max_cards {
            r
        } else {
            self.max_cards * 2 - r
        };
        let mut cards = deck();
        cards.shuffle(rng);
        for p in &mut self.players {
            p.hand.clear();
            p.bid = None;
            p.tricks = 0;
            p.void_suits.clear();
        }
        // Deal counterclockwise, one card at a time, starting after the dealer.
        for _ in 0..self.cards_per_player {
            for offset in 1..=self.players.len() {
                let index = (self.dealer_index + offset) % self.players.len();
                self.players[index]
                    .hand
                    .push(cards.pop().expect("the configured hand size fits the deck"));
            }
        }
        self.phase = Phase::Bidding;
        self.trick_starter_index = self.counterclockwise(self.dealer_index);
        self.turn_index = Some(self.trick_starter_index);
        self.current_trick.clear();
        self.last_trick = None;
        self.cards_seen.clear();
        self.won_tricks.clear();
        self.ready_at_ms = 0;
        self.deal_timing = None;
    }

    pub fn schedule_deal(&mut self, now: i64) {
        let timing = DealTiming {
            started_at_ms: now,
            shuffle_ms: self.pace.scaled(1_570),
            step_ms: self.pace.scaled(86),
            throw_ms: self.pace.scaled(450),
        };
        let cards = u32::from(self.cards_per_player) * self.players.len() as u32;
        self.ready_at_ms = now
            + i64::from(
                timing.shuffle_ms + cards.saturating_sub(1) * timing.step_ms + timing.throw_ms,
            );
        self.deal_timing = Some(timing);
    }

    pub fn require_ready(&self, now: i64) -> Result<()> {
        if now < self.ready_at_ms {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "table_busy",
                "Aguarde a mesa concluir a animação.",
            ));
        }
        Ok(())
    }

    pub fn schedule_collection(&mut self, now: i64) {
        self.ready_at_ms = 0;
        if !self.current_trick.is_empty() {
            return;
        }
        let Some(trick) = self.last_trick.as_mut() else {
            return;
        };
        trick.collect_at_ms = now + i64::from(self.pace.scaled(420 + self.pace.collect_pause_ms));
        trick.sweep_ms = self.pace.scaled(900);
        if let Some(last) = self.won_tricks.last_mut() {
            last.collect_at_ms = trick.collect_at_ms;
            last.sweep_ms = trick.sweep_ms;
        }
        let pause = if matches!(self.phase, Phase::RoundComplete | Phase::Finished) {
            self.pace.next_stage_pause_ms
        } else {
            self.pace.next_trick_pause_ms
        };
        self.ready_at_ms =
            trick.collect_at_ms + i64::from(trick.sweep_ms + self.pace.scaled(pause));
    }

    pub fn bid(&mut self, user_id: &str, bid: u8) -> Result<()> {
        self.require_phase(Phase::Bidding)?;
        let index = self.require_turn(user_id)?;
        if bid > self.cards_per_player {
            return Err(ApiError::bad(
                "invalid_bid",
                "A aposta não pode superar o número de rodadas do ciclo.",
            ));
        }
        self.players[index].bid = Some(bid);
        self.ready_at_ms = 0;
        if self.players.iter().all(|p| p.bid.is_some()) {
            self.phase = Phase::Playing;
            self.turn_index = Some(self.trick_starter_index);
        } else {
            self.turn_index = Some(self.counterclockwise(index));
        }
        Ok(())
    }

    pub fn play(&mut self, user_id: &str, card: Card) -> Result<()> {
        self.require_phase(Phase::Playing)?;
        let index = self.require_turn(user_id)?;
        let hand = &self.players[index].hand;
        let position = hand
            .iter()
            .position(|c| *c == card)
            .ok_or_else(|| ApiError::bad("card_not_in_hand", "Esta carta não está na sua mão."))?;
        if let Some(lead) = self.current_trick.first().map(|p| p.card.suit)
            && card.suit != lead
            && hand.iter().any(|c| c.suit == lead)
        {
            return Err(ApiError::bad(
                "must_follow_suit",
                "Você precisa seguir o naipe da primeira carta quando tiver esse naipe.",
            ));
        }
        self.players[index].hand.remove(position);
        if let Some(lead) = self.current_trick.first().map(|p| p.card.suit)
            && card.suit != lead
            && !self.players[index].void_suits.contains(&lead)
        {
            self.players[index].void_suits.push(lead);
        }
        self.cards_seen.push(card);
        self.current_trick.push(PlayedCard {
            player_id: user_id.to_owned(),
            card,
        });
        if self.current_trick.len() == self.players.len() {
            let lead = self.current_trick[0].card.suit;
            let winner_id = self
                .current_trick
                .iter()
                .max_by_key(|p| card_strength(p.card, lead))
                .expect("there is a leading card")
                .player_id
                .clone();
            let winner = self
                .players
                .iter()
                .position(|p| p.id == winner_id)
                .expect("the winner is seated");
            self.players[winner].tricks += 1;
            let trick = TrickResult {
                cards: std::mem::take(&mut self.current_trick),
                winner_id,
                collect_at_ms: 0,
                sweep_ms: 0,
            };
            self.last_trick = Some(trick.clone());
            self.won_tricks.push(trick);
            self.trick_starter_index = winner;
            if self.players.iter().all(|p| p.hand.is_empty()) {
                self.finish_round();
            } else {
                self.turn_index = Some(winner);
            }
        } else {
            self.turn_index = Some(self.counterclockwise(index));
        }
        Ok(())
    }

    fn finish_round(&mut self) {
        let results = self
            .players
            .iter_mut()
            .map(|p| {
                let bid = p.bid.expect("all bids were collected before play");
                let points = score(bid, p.tricks);
                p.score += points;
                PlayerResult {
                    player_id: p.id.clone(),
                    bid,
                    tricks: p.tricks,
                    points,
                    total: p.score,
                }
            })
            .collect();
        self.history.push(RoundResult {
            round: self.round,
            cards_per_player: self.cards_per_player,
            results,
        });
        self.turn_index = None;
        self.phase = if self.round == u16::from(self.max_cards) * 2 - 1 {
            Phase::Finished
        } else {
            Phase::RoundComplete
        };
    }

    pub fn next_round(&mut self) -> Result<()> {
        self.require_phase(Phase::RoundComplete)?;
        self.round += 1;
        self.dealer_index = self.counterclockwise(self.dealer_index);
        self.deal_round(&mut OsRng);
        Ok(())
    }

    pub fn reset(&mut self) {
        let old_players = self.players.clone();
        let random_bots = self.random_bots;
        let players = old_players
            .iter()
            .map(|p| (p.id.clone(), p.name.clone()))
            .collect();
        let max = self.max_cards;
        let revision = self.revision;
        let pace = self.pace;
        *self = Self::default();
        self.revision = revision;
        self.pace = pace;
        if random_bots {
            let host = &old_players[0];
            let reserved_joana = old_players.iter().any(|p| p.id == "bot-joana");
            self.configure_bots(
                host.id.clone(),
                host.name.clone(),
                (old_players.len() - 1) as u8,
                None,
                reserved_joana,
            )
            .expect("the previous bot configuration was valid");
            return;
        }
        if !old_players.is_empty() {
            self.configure(players, Some(max))
                .expect("existing players and settings are valid");
            for (player, old) in self.players.iter_mut().zip(old_players) {
                player.is_bot = old.is_bot;
                player.bot_level = old.bot_level;
            }
        }
    }

    fn require_phase(&self, phase: Phase) -> Result<()> {
        if self.phase != phase {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "invalid_phase",
                "Esta ação não está disponível nesta fase da partida.",
            ));
        }
        Ok(())
    }

    fn require_turn(&self, user_id: &str) -> Result<usize> {
        let index = self
            .turn_index
            .ok_or_else(|| ApiError::bad("no_turn", "A partida não está esperando uma jogada."))?;
        if self.players[index].id != user_id {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "not_your_turn",
                "Aguarde a sua vez.",
            ));
        }
        Ok(index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eligible_random_draw_can_seat_joana_only_once() {
        use rand::{SeedableRng, rngs::StdRng};
        let mut rng = StdRng::seed_from_u64(2026);
        let mut seen_joana = false;
        for _ in 0..128 {
            let mut game = Game::default();
            game.configure_bots("host".into(), "Host".into(), 6, None, false)
                .unwrap();
            game.draw_bot_levels(true, &mut rng);
            let joanas = game
                .players
                .iter()
                .filter(|p| p.bot_level == Some(BotLevel::Joana))
                .count();
            assert!(joanas <= 1);
            assert_eq!(
                game.players.iter().any(|p| p.name == "Nico · Bot"),
                joanas == 0
            );
            seen_joana |= joanas == 1;
            game.reset();
            assert!(
                game.players
                    .iter()
                    .all(|p| p.name != "Joana" && p.bot_level.is_none())
            );
        }
        assert!(seen_joana);
    }
    fn configured(n: usize, _max: u8) -> Game {
        let mut g = Game::default();
        g.configure(
            (0..n)
                .map(|i| (i.to_string(), format!("Player {i}")))
                .collect(),
            None,
        )
        .unwrap();
        g
    }
    #[test]
    fn scoring_matches_house_rules() {
        let exact = [10, 11, 12, 13, 14, 15, 16, 17];
        let missed = [0, -1, -2, -3, -4, -5, -6, -7];
        for bid in 0..=7 {
            for tricks in 0..=7 {
                let expected = if tricks == bid { exact } else { missed };
                assert_eq!(score(bid, tricks), expected[usize::from(bid)]);
            }
        }
    }
    #[test]
    fn deck_is_52_unique_cards_and_seven_player_deal_fits() {
        assert_eq!(deck().into_iter().collect::<HashSet<_>>().len(), 52);
        let mut g = configured(7, 7);
        g.start(false).unwrap();
        g.round = 7;
        g.deal_round(&mut OsRng);
        let all: Vec<_> = g
            .players
            .iter()
            .flat_map(|p| p.hand.iter().copied())
            .collect();
        assert_eq!(all.len(), 49);
        assert_eq!(all.into_iter().collect::<HashSet<_>>().len(), 49);
    }
    #[test]
    fn player_limit_and_round_limits_are_enforced() {
        let mut g = Game::default();
        assert!(
            g.configure(
                (0..8).map(|i| (i.to_string(), i.to_string())).collect(),
                None
            )
            .is_err()
        );
        assert!(
            g.configure(
                vec![("a".into(), "a".into()), ("a".into(), "a".into())],
                None
            )
            .is_err()
        );
        assert!(
            g.configure(
                (0..7).map(|i| (i.to_string(), i.to_string())).collect(),
                Some(8)
            )
            .is_err()
        );
    }
    #[test]
    fn must_follow_suit_and_non_trump_off_suit_cannot_win() {
        let mut g = configured(3, 2);
        g.start(false).unwrap();
        g.phase = Phase::Playing;
        g.turn_index = Some(0);
        g.cards_per_player = 2;
        for p in &mut g.players {
            p.bid = Some(0);
        }
        g.trick_starter_index = 0;
        g.players[0].hand = vec![
            Card {
                suit: Suit::Hearts,
                rank: 13,
            },
            Card {
                suit: Suit::Clubs,
                rank: 2,
            },
        ];
        g.players[1].hand = vec![
            Card {
                suit: Suit::Hearts,
                rank: 5,
            },
            Card {
                suit: Suit::Spades,
                rank: 13,
            },
        ];
        g.players[2].hand = vec![
            Card {
                suit: Suit::Spades,
                rank: 12,
            },
            Card {
                suit: Suit::Clubs,
                rank: 8,
            },
        ];
        g.play(
            "0",
            Card {
                suit: Suit::Hearts,
                rank: 13,
            },
        )
        .unwrap();
        assert_eq!(
            g.play(
                "1",
                Card {
                    suit: Suit::Spades,
                    rank: 13
                }
            )
            .unwrap_err()
            .code,
            "must_follow_suit"
        );
        assert_eq!(
            g.view("1").legal_cards,
            vec![Card {
                suit: Suit::Hearts,
                rank: 5
            }]
        );
        g.play(
            "1",
            Card {
                suit: Suit::Hearts,
                rank: 5,
            },
        )
        .unwrap();
        g.play(
            "2",
            Card {
                suit: Suit::Spades,
                rank: 12,
            },
        )
        .unwrap();
        assert_eq!(g.last_trick.as_ref().unwrap().winner_id, "0");
        assert_eq!(g.turn_index, Some(0));
        assert_eq!(g.players[0].tricks, 1);
    }
    #[test]
    fn gold_ace_beats_other_kings_but_cannot_break_follow_suit() {
        let mut g = configured(3, 7);
        g.start(false).unwrap();
        g.phase = Phase::Playing;
        g.turn_index = Some(0);
        g.trick_starter_index = 0;
        g.cards_per_player = 2;
        for p in &mut g.players {
            p.bid = Some(0);
        }
        g.players[0].hand = vec![
            Card {
                suit: Suit::Hearts,
                rank: 13,
            },
            Card {
                suit: Suit::Clubs,
                rank: 2,
            },
        ];
        g.players[1].hand = vec![
            Card {
                suit: Suit::Hearts,
                rank: 2,
            },
            Card {
                suit: Suit::Diamonds,
                rank: 13,
            },
        ];
        g.players[2].hand = vec![
            Card {
                suit: Suit::Diamonds,
                rank: 1,
            },
            Card {
                suit: Suit::Clubs,
                rank: 8,
            },
        ];
        g.play(
            "0",
            Card {
                suit: Suit::Hearts,
                rank: 13,
            },
        )
        .unwrap();
        assert_eq!(
            g.play(
                "1",
                Card {
                    suit: Suit::Diamonds,
                    rank: 13
                }
            )
            .unwrap_err()
            .code,
            "must_follow_suit"
        );
        g.play(
            "1",
            Card {
                suit: Suit::Hearts,
                rank: 2,
            },
        )
        .unwrap();
        g.play(
            "2",
            Card {
                suit: Suit::Diamonds,
                rank: 1,
            },
        )
        .unwrap();
        assert_eq!(g.last_trick.as_ref().unwrap().winner_id, "2");
        assert_eq!(g.turn_index, Some(2));
        for suit in [Suit::Clubs, Suit::Diamonds, Suit::Hearts, Suit::Spades] {
            let ascending: Vec<_> = (2..=13)
                .chain([1])
                .map(|rank| card_strength(Card { suit, rank }, suit))
                .collect();
            assert!(ascending.windows(2).all(|pair| pair[0] < pair[1]));
        }
    }
    #[test]
    fn wrong_turn_invalid_card_and_early_actions_do_not_mutate_game() {
        let mut g = configured(2, 2);
        g.start(false).unwrap();
        let before = serde_json::to_string(&g).unwrap();
        assert!(g.bid("0", 0).is_err());
        assert!(g.bid("1", 2).is_err());
        assert!(
            g.play(
                "1",
                Card {
                    suit: Suit::Clubs,
                    rank: 2
                }
            )
            .is_err()
        );
        assert_eq!(serde_json::to_string(&g).unwrap(), before);
        g.bid("1", 0).unwrap();
        g.bid("0", 0).unwrap();
        assert!(
            g.play(
                "1",
                Card {
                    suit: Suit::Clubs,
                    rank: 0
                }
            )
            .is_err()
        );
    }
    #[test]
    fn views_never_include_other_hands_or_the_deck() {
        let mut g = configured(3, 2);
        g.start(false).unwrap();
        let view = g.view("0");
        assert_eq!(view.own_hand, g.players[0].hand);
        assert_eq!(view.players[1].hand_count, 1);
        let value = serde_json::to_value(view).unwrap();
        assert!(value.get("deck").is_none());
        assert!(value["players"][1].get("hand").is_none());
        assert!(g.view("spectator").own_hand.is_empty());
    }
    #[test]
    fn full_match_round_progression_and_scores_are_consistent() {
        let mut g = configured(7, 3);
        g.start(false).unwrap();
        let mut sizes = vec![];
        let mut totals = [0; 7];
        loop {
            sizes.push(g.cards_per_player);
            let dealer = (usize::from(g.round) - 1) % 7;
            let mut expected_starter = (dealer + 1) % 7;
            assert_eq!(g.dealer_index, dealer);
            for offset in 0..7 {
                let seat = (expected_starter + offset) % 7;
                assert_eq!(g.turn_index, Some(seat), "bid in cycle {}", g.round);
                let id = g.players[seat].id.clone();
                let bid = (seat as u8 + g.round as u8) % (g.cards_per_player + 1);
                g.bid(&id, bid).unwrap();
            }
            let mut wins = [0; 7];
            while g.phase == Phase::Playing {
                let next = (expected_starter + g.current_trick.len()) % 7;
                assert_eq!(g.turn_index, Some(next), "play in cycle {}", g.round);
                let id = g.players[g.turn_index.unwrap()].id.clone();
                let legal = g.view(&id).legal_cards;
                g.play(&id, legal[0]).unwrap();
                if g.current_trick.is_empty() {
                    let winner = &g.last_trick.as_ref().unwrap().winner_id;
                    expected_starter = g.players.iter().position(|p| &p.id == winner).unwrap();
                    wins[expected_starter] += 1;
                }
            }
            for (seat, player) in g.players.iter().enumerate() {
                let bid = (seat as u8 + g.round as u8) % (g.cards_per_player + 1);
                let points = score(bid, wins[seat]);
                totals[seat] += points;
                let result = g
                    .history
                    .last()
                    .unwrap()
                    .results
                    .iter()
                    .find(|r| r.player_id == player.id)
                    .unwrap();
                assert_eq!((result.points, result.total), (points, totals[seat]));
                assert_eq!(player.score, totals[seat]);
            }
            assert_eq!(
                g.history
                    .last()
                    .unwrap()
                    .results
                    .iter()
                    .map(|p| p.tricks as usize)
                    .sum::<usize>(),
                g.cards_per_player as usize
            );
            if g.phase == Phase::Finished {
                break;
            }
            g.next_round().unwrap();
        }
        assert_eq!(sizes, vec![1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]);
        assert_eq!(g.history.len(), 13);
        for p in &g.players {
            assert_eq!(
                p.score,
                g.history
                    .iter()
                    .flat_map(|r| &r.results)
                    .filter(|r| r.player_id == p.id)
                    .map(|r| r.points)
                    .sum::<i32>()
            );
        }
        assert!(g.next_round().is_err());
        g.reset();
        assert_eq!(g.phase, Phase::Lobby);
        assert!(g.history.is_empty());
        assert!(g.players.iter().all(|p| p.hand.is_empty() && p.score == 0));
    }
    #[test]
    fn probabilities_use_only_known_cards_and_remaining_hand_counts() {
        let mut g = configured(3, 7);
        g.start(false).unwrap();
        let v = g.view("0");
        let own = v.own_hand[0];
        assert_eq!(
            v.card_probabilities
                .iter()
                .find(|p| p.card == own)
                .unwrap()
                .probability,
            0.0
        );
        let unseen = v.card_probabilities.iter().find(|p| p.card != own).unwrap();
        assert!((unseen.probability - 2.0 / 51.0).abs() < 1e-10);
        // Rearranging opponents' unseen hands cannot influence reported estimates.
        g.players.swap(1, 2);
        let after = g.view("0");
        assert_eq!(
            v.card_probabilities
                .iter()
                .map(|p| p.probability)
                .collect::<Vec<_>>(),
            after
                .card_probabilities
                .iter()
                .map(|p| p.probability)
                .collect::<Vec<_>>()
        );
    }
    #[test]
    fn bots_produce_legal_actions_and_complete_thirteen_stages() {
        let mut g = Game::default();
        g.configure_bots(
            "human".into(),
            "Human".into(),
            6,
            Some(BotLevel::Cuiudo),
            false,
        )
        .unwrap();
        g.start(false).unwrap();
        loop {
            while matches!(g.phase, Phase::Bidding | Phase::Playing) {
                let (id, action) = g.automatic_action().unwrap_or_else(|| {
                    assert_eq!(g.players[g.turn_index.unwrap()].id, "human");
                    (
                        "human".to_owned(),
                        if g.phase == Phase::Bidding {
                            BotAction::Bid(0)
                        } else {
                            BotAction::Play(g.view("human").legal_cards[0])
                        },
                    )
                });
                match action {
                    BotAction::Bid(b) => g.bid(&id, b).unwrap(),
                    BotAction::Play(c) => g.play(&id, c).unwrap(),
                };
            }
            if g.phase == Phase::Finished {
                break;
            }
            g.next_round().unwrap();
        }
        assert_eq!(g.history.len(), 13);
        assert!(!g.view("human").winners.is_empty());
        g.reset();
        assert_eq!(g.view("human").mode, "bots");
        assert!(g.players.iter().skip(1).all(|p| p.is_bot));
    }
}
