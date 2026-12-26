-- Native recent history and Last.fm reconciliation use the completion moment.
-- A stale startedAt can survive an iOS suspension; completed_at is emitted when
-- Swift actually records the completion and is therefore the stable clock.
UPDATE plays
SET played_at = completed_at,
    play_date = strftime('%Y-%m-%d', completed_at, 'unixepoch', '+7 hours'),
    hour = CAST(strftime('%H', completed_at, 'unixepoch', '+7 hours') AS INTEGER),
    minute = CAST(strftime('%M', completed_at, 'unixepoch', '+7 hours') AS INTEGER)
WHERE source = 'native'
  AND completed_at IS NOT NULL
  AND (played_at IS NOT completed_at
       OR play_date IS NOT strftime('%Y-%m-%d', completed_at, 'unixepoch', '+7 hours')
       OR hour IS NOT CAST(strftime('%H', completed_at, 'unixepoch', '+7 hours') AS INTEGER)
       OR minute IS NOT CAST(strftime('%M', completed_at, 'unixepoch', '+7 hours') AS INTEGER));
