import {createContext, useContext, type ReactNode} from 'react';

const PanePortalContext=createContext<HTMLElement|null>(null);

export function PanePortalProvider({target,children}:{target:HTMLElement|null;children:ReactNode}) {
  return <PanePortalContext.Provider value={target}>{children}</PanePortalContext.Provider>;
}

export function usePanePortalTarget() {
  const target=useContext(PanePortalContext);
  return target || document.body;
}
