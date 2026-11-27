use crate::game::{BotAction, BotLevel, Card, Game, Phase, Suit, card_strength, deck, score};
use rand::{Rng, seq::SliceRandom};
use std::collections::HashSet;

pub(crate) fn decide(game: &Game, seat: usize, level: BotLevel) -> Option<BotAction> {
    let player = &game.players[seat];
    let mut rng = rand::thread_rng();
    let trials = match level {
        BotLevel::Bagual => 12,
        BotLevel::Gaucho => 40,
        BotLevel::Joana => 128,
        _ => 0,
    };
    if game.phase == Phase::Bidding {
        let bid = if trials > 0 {
            let bids = (0..=game.cards_per_player)
                .map(BotAction::Bid)
                .collect::<Vec<_>>();
            return search(
                game,
                seat,
                &bids,
                trials,
                level == BotLevel::Joana,
                &mut rng,
            );
        } else if level == BotLevel::Nutella {
            rng.gen_range(0..=game.cards_per_player)
        } else {
            estimate_bid(&player.hand, game.players.len())
        };
        return Some(BotAction::Bid(bid));
    }
    if game.phase != Phase::Playing {
        return None;
    }
    let lead = game.current_trick.first().map(|play| play.card.suit);
    let legal = legal_cards(&player.hand, lead);
    if legal.len() < 2 || level == BotLevel::Nutella {
        return legal.choose(&mut rng).copied().map(BotAction::Play);
    }
    if trials > 0 {
        let actions = legal.into_iter().map(BotAction::Play).collect::<Vec<_>>();
        return search(
            game,
            seat,
            &actions,
            trials,
            level == BotLevel::Joana,
            &mut rng,
        );
    }
    let target = player.bid.unwrap_or_default();
    let need_win = player.tricks < target;
    let best = lead.map(|suit| {
        game.current_trick
            .iter()
            .map(|play| card_strength(play.card, suit))
            .max()
            .unwrap()
    });
    let chosen = if level == BotLevel::Raiz {
        // A simple high/low strategy. It doesn't look at cards already on the table.
        let strength = |card: &Card| card_strength(*card, lead.unwrap_or(card.suit));
        if need_win {
            legal.iter().max_by_key(|c| strength(c))
        } else {
            legal.iter().min_by_key(|c| strength(c))
        }
        .copied()?
    } else {
        tactical_card(&legal, lead, best, need_win)
    };
    Some(BotAction::Play(chosen))
}

fn estimate_bid(hand: &[Card], seats: usize) -> u8 {
    let expected: f64 = hand
        .iter()
        .map(|card| {
            if card.suit == Suit::Diamonds {
                0.55 + f64::from(card.rank_strength()) / 30.0
            } else {
                (f64::from(card.rank_strength()) / 14.0).powi((seats - 1) as i32) * 0.65
            }
        })
        .sum();
    expected.round() as u8
}

fn legal_cards(hand: &[Card], lead: Option<Suit>) -> Vec<Card> {
    let must_follow = lead.filter(|suit| hand.iter().any(|card| card.suit == *suit));
    hand.iter()
        .copied()
        .filter(|card| must_follow.is_none_or(|suit| card.suit == suit))
        .collect()
}

fn tactical_card(
    legal: &[Card],
    lead: Option<Suit>,
    best: Option<(u8, u8)>,
    need_win: bool,
) -> Card {
    let strength = |card: Card| card_strength(card, lead.unwrap_or(card.suit));
    let low = || *legal.iter().min_by_key(|&&card| strength(card)).unwrap();
    if need_win {
        if let Some(best) = best {
            legal
                .iter()
                .copied()
                .filter(|&card| strength(card) > best)
                .min_by_key(|&card| strength(card))
                .unwrap_or_else(low)
        } else {
            *legal.iter().max_by_key(|&&card| strength(card)).unwrap()
        }
    } else {
        // When we can duck the trick, shed the strongest card that still loses.
        best.and_then(|best| {
            legal
                .iter()
                .copied()
                .filter(|&card| strength(card) < best)
                .max_by_key(|&card| strength(card))
        })
        .unwrap_or_else(low)
    }
}

fn search(
    game: &Game,
    seat: usize,
    actions: &[BotAction],
    trials: usize,
    joana: bool,
    rng: &mut impl Rng,
) -> Option<BotAction> {
    let own = &game.players[seat].hand;
    let known = own
        .iter()
        .chain(&game.cards_seen)
        .chain(game.current_trick.iter().map(|play| &play.card))
        .copied()
        .collect::<HashSet<_>>();
    let mut unknown = deck()
        .into_iter()
        .filter(|card| !known.contains(card))
        .collect::<Vec<_>>();
    let turn = game.turn_index?;
    let starter = game.trick_starter_index;
    let table = game
        .current_trick
        .iter()
        .map(|play| {
            let index = game
                .players
                .iter()
                .position(|p| p.id == play.player_id)
                .unwrap();
            (index, play.card)
        })
        .collect::<Vec<_>>();
    let mut totals = vec![0.; actions.len()];
    let mut samples = 0;
    for _ in 0..trials {
        unknown.shuffle(rng);
        let Some(hands) = sample_hands(game, seat, &unknown) else {
            continue;
        };
        samples += 1;
        let mut bids = game
            .players
            .iter()
            .enumerate()
            .map(|(i, p)| {
                p.bid
                    .unwrap_or_else(|| estimate_bid(&hands[i], hands.len()))
            })
            .collect::<Vec<_>>();
        let tricks = game.players.iter().map(|p| p.tricks).collect::<Vec<_>>();
        for (i, &action) in actions.iter().enumerate() {
            let (start_turn, first_card) = match action {
                BotAction::Bid(bid) => {
                    bids[seat] = bid;
                    (starter, None)
                }
                BotAction::Play(card) => (turn, Some(card)),
            };
            let result = rollout(
                hands.clone(),
                tricks.clone(),
                &bids,
                start_turn,
                table.clone(),
                first_card,
            );
            let points = f64::from(score(bids[seat], result[seat]));
            totals[i] += if joana {
                let best_rival = game
                    .players
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != seat)
                    .map(|(j, p)| p.score + score(bids[j], result[j]))
                    .max()
                    .unwrap_or_default();
                let margin = game.players[seat].score + points as i32 - best_rival;
                if game.round == 13 {
                    // At the final stage, maximize the chance of winning the match.
                    30.0 * f64::from(if margin > 0 {
                        2
                    } else if margin == 0 {
                        1
                    } else {
                        0
                    }) + points
                        + f64::from(margin) * 0.05
                } else {
                    points + f64::from(margin) * 0.12
                }
            } else {
                points
            };
        }
    }
    if samples == 0 {
        return match actions.first()? {
            BotAction::Bid(_) => Some(BotAction::Bid(estimate_bid(own, game.players.len()))),
            BotAction::Play(_) => {
                let cards = actions
                    .iter()
                    .filter_map(|action| match action {
                        BotAction::Play(card) => Some(*card),
                        _ => None,
                    })
                    .collect::<Vec<_>>();
                let lead = table.first().map(|(_, card)| card.suit);
                let best = lead.and_then(|suit| {
                    table
                        .iter()
                        .map(|(_, card)| card_strength(*card, suit))
                        .max()
                });
                let player = &game.players[seat];
                Some(BotAction::Play(tactical_card(
                    &cards,
                    lead,
                    best,
                    player.tricks < player.bid.unwrap_or_default(),
                )))
            }
        };
    }
    actions
        .iter()
        .copied()
        .zip(totals)
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(action, _)| action)
}

fn sample_hands(game: &Game, seat: usize, unknown: &[Card]) -> Option<Vec<Vec<Card>>> {
    // Treat each unseen hand slot as a matching problem. A card can occupy
    // any slot whose player has not publicly shown they are void in its suit.
    let mut slots = (0..game.players.len())
        .filter(|&i| i != seat)
        .flat_map(|i| std::iter::repeat_n(i, game.players[i].hand.len()))
        .collect::<Vec<_>>();
    slots.sort_by_key(|&i| std::cmp::Reverse(game.players[i].void_suits.len()));
    let mut owners = vec![None; unknown.len()];
    for slot in 0..slots.len() {
        let mut visited = vec![false; unknown.len()];
        if !place(slot, &slots, game, unknown, &mut owners, &mut visited) {
            return None;
        }
    }
    let mut hands = vec![Vec::new(); game.players.len()];
    hands[seat] = game.players[seat].hand.clone();
    for (&card, owner) in unknown.iter().zip(owners) {
        if let Some(slot) = owner {
            hands[slots[slot]].push(card);
        }
    }
    Some(hands)
}

fn place(
    slot: usize,
    slots: &[usize],
    game: &Game,
    unknown: &[Card],
    owners: &mut [Option<usize>],
    visited: &mut [bool],
) -> bool {
    let voids = &game.players[slots[slot]].void_suits;
    // Prefer an available card before reassigning a previously placed one.
    for (i, card) in unknown.iter().enumerate() {
        if !visited[i] && owners[i].is_none() && !voids.contains(&card.suit) {
            owners[i] = Some(slot);
            return true;
        }
    }
    for (i, card) in unknown.iter().enumerate() {
        if visited[i] || voids.contains(&card.suit) {
            continue;
        }
        visited[i] = true;
        if let Some(previous) = owners[i]
            && place(previous, slots, game, unknown, owners, visited)
        {
            owners[i] = Some(slot);
            return true;
        }
    }
    false
}

fn rollout(
    mut hands: Vec<Vec<Card>>,
    mut tricks: Vec<u8>,
    bids: &[u8],
    mut turn: usize,
    mut table: Vec<(usize, Card)>,
    mut first: Option<Card>,
) -> Vec<u8> {
    let seats = hands.len();
    while !hands[turn].is_empty() {
        let lead = table.first().map(|(_, card)| card.suit);
        let card = first.take().unwrap_or_else(|| {
            let legal = legal_cards(&hands[turn], lead);
            let best = lead.and_then(|suit| {
                table
                    .iter()
                    .map(|(_, card)| card_strength(*card, suit))
                    .max()
            });
            tactical_card(&legal, lead, best, tricks[turn] < bids[turn])
        });
        let position = hands[turn].iter().position(|c| *c == card).unwrap();
        hands[turn].swap_remove(position);
        table.push((turn, card));
        if table.len() == seats {
            let lead = table[0].1.suit;
            let (winner, _) = table
                .iter()
                .max_by_key(|(_, card)| card_strength(*card, lead))
                .unwrap();
            tricks[*winner] += 1;
            turn = *winner;
            table.clear();
        } else {
            turn = (turn + 1) % seats;
        }
    }
    tricks
}
