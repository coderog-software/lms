import type { PlatformSite } from '@coderog/contracts';
import { createContext, useContext } from 'react';

const PlatformContext = createContext<PlatformSite | null>(null);
export const PlatformProvider = PlatformContext.Provider;

export function usePlatform(): PlatformSite {
  const platform = useContext(PlatformContext);
  if (!platform) throw new Error('usePlatform needs a PlatformProvider');
  return platform;
}
