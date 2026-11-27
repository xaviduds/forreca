-- Keep every existing seat, hand and difficulty when updating the saved roster.
WITH seats AS (
    SELECT j.key AS seat, j.value AS player,
           row_number() OVER (ORDER BY j.key) AS ordinal,
           count(*) OVER () AS total,
           max(json_extract(j.value,'$.bot_level') IS 'joana') OVER () AS has_joana
    FROM game_state, json_each(state_json,'$.players') j
    WHERE json_extract(j.value,'$.is_bot') = 1
), roster AS (
    SELECT j.key, CASE WHEN seats.seat IS NULL THEN j.value ELSE
        json_set(j.value,'$.name',CASE
            WHEN json_extract(j.value,'$.bot_level') = 'joana' THEN 'Joana'
            WHEN ordinal = total AND has_joana = 0 THEN 'Nico · Bot'
            ELSE json_extract('["Sophia","Nina","Laura","Georgia","Eduardo","Francisco"]',
                              '$[' || (ordinal - 1) || ']') || ' · Bot' END)
        END AS player
    FROM game_state, json_each(state_json,'$.players') j
    LEFT JOIN seats ON seats.seat = j.key ORDER BY j.key
)
UPDATE game_state SET state_json=json_set(state_json,'$.players',
    json((SELECT json_group_array(json(player)) FROM roster)))
WHERE EXISTS (SELECT 1 FROM seats);
