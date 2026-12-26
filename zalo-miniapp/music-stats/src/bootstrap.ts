import {initializeLargeCache} from './lib/large-cache';
void initializeLargeCache().then(()=>import('./app'));
