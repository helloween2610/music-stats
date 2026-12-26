import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
test('quarantined playlist reader never enters MediaPlayer; song snapshots stay detached',()=>{
 const dir=mkdtempSync(join(tmpdir(),'stats-media-snapshot-'));mkdirSync(join(dir,'MediaPlayer'));
 writeFileSync(join(dir,'MediaPlayer/MediaPlayer.h'),`#import <Foundation/Foundation.h>
 typedef NS_ENUM(NSInteger, MPMediaGrouping) {MPMediaGroupingPlaylist=6};
 extern NSString * const MPMediaPlaylistPropertyPersistentID;
 extern NSString * const MPMediaItemPropertyPersistentID;
 @interface MPMediaLibrary : NSObject
@property(nonatomic) NSDate *lastModifiedDate;
+(instancetype)defaultMediaLibrary;
@end
@interface MPMediaItem : NSObject @end
 @interface MPMediaPlaylist : NSObject
 @property(nonatomic) uint64_t persistentID;
 @property(nonatomic,readonly) NSArray *items;
 @end
 @interface MPMediaPropertyPredicate : NSObject
 @property(nonatomic) NSNumber *value;
 +(instancetype)predicateWithValue:(id)value forProperty:(NSString *)property;
 @end
 @interface MPMediaQuery : NSObject
 @property(nonatomic) MPMediaGrouping groupingType;
 @property(nonatomic,readonly) NSArray *items;
 +(instancetype)songsQuery;
 -(void)addFilterPredicate:(MPMediaPropertyPredicate *)predicate;
 @end`);
 writeFileSync(join(dir,'main.m'),`#import "MediaPlayerSafeSnapshot.h"
 NSString * const MPMediaPlaylistPropertyPersistentID=@"playlistPersistentID";
 NSString * const MPMediaItemPropertyPersistentID=@"persistentID";
 static NSMutableArray *rows;static NSNumber *queried; static NSUInteger generationReads;
 @implementation MPMediaLibrary
@synthesize lastModifiedDate = _lastModifiedDate;
-(NSDate *)lastModifiedDate { generationReads++; return _lastModifiedDate; }
+(instancetype)defaultMediaLibrary {static MPMediaLibrary *lib; if(!lib){lib=[self new];lib.lastModifiedDate=[NSDate dateWithTimeIntervalSince1970:1];}return lib;}
@end
// An array that changes while it is being materialized must never publish a
// partial snapshot or receive an out-of-range access.
@interface ChangingArray : NSArray
@property(nonatomic) BOOL changed;
@property(nonatomic) BOOL generationOnly;
@end
@implementation ChangingArray
-(NSUInteger)count { return self.changed && !self.generationOnly ? 1 : 3; }
-(id)objectAtIndex:(NSUInteger)i {
 NSCAssert(i < self.count,@"must reject changed count before access");
 self.changed=YES;
 if(self.generationOnly) [MPMediaLibrary defaultMediaLibrary].lastModifiedDate=[NSDate dateWithTimeIntervalSince1970:2];
 return [MPMediaItem new];
}
@end
@implementation MPMediaItem @end
 @implementation MPMediaPlaylist
 -(NSArray *)items { [NSException raise:@"StaleContainer" format:@"must never read"];return nil; }
 @end
 @implementation MPMediaPropertyPredicate
 +(instancetype)predicateWithValue:(id)value forProperty:(NSString *)property {NSCAssert([property isEqual:MPMediaPlaylistPropertyPersistentID],@"filter");MPMediaPropertyPredicate *p=[self new];p.value=value;return p;}
 @end
 @implementation MPMediaQuery
 +(instancetype)songsQuery{return [self new];}
 -(void)addFilterPredicate:(MPMediaPropertyPredicate *)p{queried=p.value;}
 -(NSArray *)items{return rows;}
 @end
 int main(){@autoreleasepool{
 MPMediaItem *a=[MPMediaItem new],*b=[MPMediaItem new];rows=[@[b,a,b] mutableCopy];
 MPMediaPlaylist *pl=[MPMediaPlaylist new];pl.persistentID=42;
 generationReads=0; queried=nil;
 NSCAssert(StatsSafePlaylistItems(pl)==nil && queried==nil && generationReads==0,@"no live playlist read at all");
 NSArray *songs=StatsSafeSongItems();
 NSCAssert(generationReads==2,@"bounded generation reads");
 NSCAssert(([songs isEqual:@[b,a,b]]),@"song order and duplicates retained");
 [rows removeAllObjects]; NSCAssert(songs.count==3,@"detached songs");
 rows=(id)[ChangingArray new];NSCAssert(StatsSafeSongItems()==nil,@"reject shrinking result");
 ChangingArray *changing=[ChangingArray new];changing.generationOnly=YES;rows=(id)changing;
 NSCAssert(StatsSafeSongItems()==nil,@"reject changed generation");
 [MPMediaLibrary defaultMediaLibrary].lastModifiedDate=[NSDate date];
 NSCAssert(StatsSafePlaylistItems(pl)==nil,@"blocked during edits too");
 puts("PASS");}}
 `);
 execFileSync('xcrun',['clang','-fobjc-arc','-fobjc-exceptions','-framework','Foundation','-I',dir,'-I',resolve('ios/App/App'),resolve('ios/App/App/MediaPlayerSafeSnapshot.m'),join(dir,'main.m'),'-o',join(dir,'test')]);
 assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
});
