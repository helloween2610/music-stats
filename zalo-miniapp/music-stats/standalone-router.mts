import type {Plugin} from 'vite';

// ZMPRouter infers a Zalo /zapps/<APP_ID> basename from NODE_ENV. Standalone
// web/Mac shells need their own base even when React is built for production.
// Keep this adapter out of vite.ios.config and the actual Zalo build.
export function standaloneRouter():Plugin {
  return {
    name:'standalone-router-base',
    enforce:'pre',
    transform(code,id){
      if(!/\/zmp-ui\/esm\/components\/router\/ZMPRouter\.js(?:\?|$)/.test(id))return;
      const assignment='basepath = "/zapps/" + window.APP_ID;';
      if(!code.includes(assignment))this.error('ZMPRouter changed: review the standalone basename adapter before releasing.');
      return {code:code.replace(assignment,'basepath = window.BASE_PATH || "";'),map:null};
    },
  };
}
