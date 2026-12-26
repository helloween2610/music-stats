#import <Foundation/Foundation.h>
#import <MediaPlayer/MediaPlayer.h>

NS_ASSUME_NONNULL_BEGIN

/// Materializes a live result set; returns nil on detected changes/failure.
/// Apple internal dispatch exceptions may terminate before our catch boundary.
FOUNDATION_EXPORT NSArray<MPMediaItem *> * _Nullable StatsSafePlaylistItems(MPMediaPlaylist *playlist);

FOUNDATION_EXPORT NSArray<MPMediaItem *> * _Nullable StatsSafeSongItems(void);

FOUNDATION_EXPORT MPMediaItem * _Nullable StatsSafeSongItem(NSNumber *persistentID);

NS_ASSUME_NONNULL_END
