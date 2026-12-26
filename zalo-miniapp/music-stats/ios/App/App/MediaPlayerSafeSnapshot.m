#import "MediaPlayerSafeSnapshot.h"

// MediaPlayer arrays are live proxies. Fast enumeration fetches batches using
// an earlier count; a shrinking library can invalidate that range. Check each
// index and the library generation, and never return a partial snapshot.
static NSArray<MPMediaItem *> *StatsMaterializeItems(NSArray<MPMediaItem *> *items) {
    NSDate *generation = [MPMediaLibrary defaultMediaLibrary].lastModifiedDate;
    NSUInteger count = items.count;
    NSMutableArray<MPMediaItem *> *snapshot = [NSMutableArray arrayWithCapacity:count];
    for (NSUInteger index = 0; index < count; index++) {
        // lastModifiedDate may synchronously contact the media-library service.
        // Read it once at either boundary, never once per song on the UI actor.
        if (items.count != count) return nil;
        MPMediaItem *item = [items objectAtIndex:index];
        if (!item) return nil;
        [snapshot addObject:item];
    }
    if (items.count != count ||
        ![generation isEqualToDate:[MPMediaLibrary defaultMediaLibrary].lastModifiedDate]) return nil;
    return [snapshot copy];
}

// Quarantined: do not reintroduce ML3ContainerQueryResultSet enumeration.
// Even a fresh query with unchanged generation can abort inside Apple dispatch.
NSArray<MPMediaItem *> * _Nullable StatsSafePlaylistItems(MPMediaPlaylist *playlist) {
    return nil;
}

NSArray<MPMediaItem *> * _Nullable StatsSafeSongItems(void) {
    @try { return StatsMaterializeItems([MPMediaQuery songsQuery].items); }
    @catch (NSException *exception) {
        NSLog(@"Stats song snapshot failed: %@", exception.name);
        return nil;
    }
}

MPMediaItem * _Nullable StatsSafeSongItem(NSNumber *persistentID) {
    @try {
        MPMediaQuery *query = [MPMediaQuery songsQuery];
        [query addFilterPredicate:[MPMediaPropertyPredicate predicateWithValue:persistentID
            forProperty:MPMediaItemPropertyPersistentID]];
        return StatsMaterializeItems(query.items).firstObject;
    } @catch (NSException *exception) {
        NSLog(@"Stats targeted song snapshot failed: %@", exception.name);
        return nil;
    }
}
