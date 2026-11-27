-- Older games stored seats clockwise, starting at the same first chair.
-- Reverse the rest of the ring and keep each in-progress role with its player.
WITH active AS (
    SELECT id, json_array_length(state_json, '$.players') AS n
    FROM game_state
    WHERE json_extract(state_json, '$.phase') <> 'lobby'
      AND json_array_length(state_json, '$.players') > 2
)
UPDATE game_state
SET state_json = json_set(state_json,
        '$.players', json((
            SELECT json_group_array(json(value))
            FROM (
                SELECT key, value FROM json_each(game_state.state_json, '$.players')
                ORDER BY (key = 0) DESC, key DESC
            )
        )),
        '$.dealer_index', (n - json_extract(state_json, '$.dealer_index')) % n,
        '$.turn_index', (n - json_extract(state_json, '$.turn_index')) % n,
        '$.trick_starter_index', (n - coalesce(json_extract(state_json, '$.trick_starter_index'), 0)) % n,
        '$.revision', revision + 1
    ),
    revision = revision + 1
FROM active
WHERE game_state.id = active.id;
