-- Apple Music's library baseline can expose the same completed play on both
-- iPhone and Mac. Their native-library event ids have different device hashes
-- but retain the same millisecond source timestamp. Keep the row already
-- reconciled to Last.fm (then the lowest id), relink bonus evidence, and remove
-- only cross-device twins within two seconds. Same-device repeat plays remain.

UPDATE bonus_event_triggers
SET play_id=(
  SELECT k.id
  FROM plays d JOIN plays k
    ON d.id=bonus_event_triggers.play_id
   AND d.source='native' AND k.source='native' AND d.id<>k.id
   AND d.native_device IS NOT NULL AND k.native_device IS NOT NULL
   AND d.native_device<>k.native_device
   AND d.native_event_id LIKE 'native-library:%'
   AND k.native_event_id LIKE 'native-library:%'
   AND ABS(CAST(substr(d.native_event_id,-13) AS INTEGER)-CAST(substr(k.native_event_id,-13) AS INTEGER))<=2000
   AND ((d.track_id IS NOT NULL AND d.track_id=k.track_id) OR
        (d.track_id IS NULL AND k.track_id IS NULL
         AND lower(trim(d.artist))=lower(trim(k.artist))
         AND lower(trim(d.title))=lower(trim(k.title))
         AND lower(trim(COALESCE(d.album,'')))=lower(trim(COALESCE(k.album,'')))))
   AND ((k.lastfm_uts IS NOT NULL AND d.lastfm_uts IS NULL) OR
        ((k.lastfm_uts IS NULL)=(d.lastfm_uts IS NULL) AND k.id<d.id))
  ORDER BY (k.lastfm_uts IS NOT NULL) DESC,k.id
  LIMIT 1
)
WHERE play_id IN (
  SELECT d.id FROM plays d JOIN plays k ON d.id<>k.id
  WHERE d.source='native' AND k.source='native'
    AND d.native_device IS NOT NULL AND k.native_device IS NOT NULL AND d.native_device<>k.native_device
    AND d.native_event_id LIKE 'native-library:%' AND k.native_event_id LIKE 'native-library:%'
    AND ABS(CAST(substr(d.native_event_id,-13) AS INTEGER)-CAST(substr(k.native_event_id,-13) AS INTEGER))<=2000
    AND ((d.track_id IS NOT NULL AND d.track_id=k.track_id) OR
         (d.track_id IS NULL AND k.track_id IS NULL
          AND lower(trim(d.artist))=lower(trim(k.artist))
          AND lower(trim(d.title))=lower(trim(k.title))
          AND lower(trim(COALESCE(d.album,'')))=lower(trim(COALESCE(k.album,'')))))
    AND ((k.lastfm_uts IS NOT NULL AND d.lastfm_uts IS NULL) OR
         ((k.lastfm_uts IS NULL)=(d.lastfm_uts IS NULL) AND k.id<d.id))
);

DELETE FROM plays AS d
WHERE d.source='native' AND d.native_event_id LIKE 'native-library:%'
  AND EXISTS (
    SELECT 1 FROM plays k
    WHERE k.source='native' AND k.id<>d.id
      AND d.native_device IS NOT NULL AND k.native_device IS NOT NULL AND d.native_device<>k.native_device
      AND k.native_event_id LIKE 'native-library:%'
      AND ABS(CAST(substr(d.native_event_id,-13) AS INTEGER)-CAST(substr(k.native_event_id,-13) AS INTEGER))<=2000
      AND ((d.track_id IS NOT NULL AND d.track_id=k.track_id) OR
           (d.track_id IS NULL AND k.track_id IS NULL
            AND lower(trim(d.artist))=lower(trim(k.artist))
            AND lower(trim(d.title))=lower(trim(k.title))
            AND lower(trim(COALESCE(d.album,'')))=lower(trim(COALESCE(k.album,'')))))
      AND ((k.lastfm_uts IS NOT NULL AND d.lastfm_uts IS NULL) OR
           ((k.lastfm_uts IS NULL)=(d.lastfm_uts IS NULL) AND k.id<d.id))
  );
