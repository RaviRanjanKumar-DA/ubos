'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { consoleAllows, type ConsolePermission } from '@ubos/shared';

/** What the signed-in person may do. The server checks every request itself; this only keeps closed doors out of sight. */
const Access = createContext<readonly string[]>([]);
export const AccessProvider = Access.Provider;
export const useAccess = () => useContext(Access);
export const useCan = (need: ConsolePermission | readonly ConsolePermission[]) => consoleAllows(useAccess(), need);

/** Shown only to people who may do it. */
export function Can({ need, children }: { need: ConsolePermission | readonly ConsolePermission[]; children: ReactNode }) {
  return useCan(need) ? <>{children}</> : null;
}

/** A page or form for looking at: without the permission its fields are locked and its buttons are gone. */
export function Editable({ need, children }: { need: ConsolePermission; children: ReactNode }) {
  if (useCan(need)) return <>{children}</>;
  return (
    <>
      <p className="small muted mb-3 mt-0 rounded-md bg-brand-50 px-3 py-2">You can see this, but your role cannot change it.</p>
      <fieldset disabled className="m-0 min-w-0 border-0 p-0 [&_button]:hidden">{children}</fieldset>
    </>
  );
}
