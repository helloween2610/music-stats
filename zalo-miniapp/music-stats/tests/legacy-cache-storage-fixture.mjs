// These API envelope tests exercise a synchronous storage double. IndexedDB
// startup/commit/restart/failure behavior is covered by large-cache.test.mjs.
export const legacyCacheStorageFixture={name:'synchronous-cache-fixture',setup(builder){
 builder.onResolve({filter:/\/large-cache$/},()=>({path:'large-cache',namespace:'cache-storage-fixture'}));
 builder.onLoad({filter:/.*/,namespace:'cache-storage-fixture'},()=>({contents:`export const isLargeCacheKey=()=>false; export const largeCacheStorage={getItem:key=>window.localStorage.getItem(key),setItem:(key,value)=>window.localStorage.setItem(key,value),removeItem:key=>window.localStorage.removeItem?.(key)};`}));
}};
