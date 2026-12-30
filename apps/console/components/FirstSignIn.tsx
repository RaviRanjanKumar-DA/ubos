'use client';

import { LogoMark } from '@ubos/ui/Logo';
import { PasswordForm, TwoFactor } from './OwnerProfile';

/** A new person's first visit: their own password, then two-factor if the owner asks for it. Nothing else opens before. */
export function FirstSignIn({ step, name, onDone, onSignOut }: { step: 'password' | '2fa'; name: string; onDone: () => void; onSignOut: () => void }) {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-10">
      <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 font-semibold"><LogoMark size={32} className="logo" /> Platform Console</span><button className="btn ghost sm" onClick={onSignOut}>Sign out</button></div>
      <div><h1 className="m-0">Welcome, {name}</h1><p className="muted mb-0 mt-1">{step === 'password' ? 'First choose a password only you know.' : 'One last step: turn on two-factor sign-in. Then the console opens.'}</p></div>
      {step === 'password' ? <PasswordForm first onChanged={onDone} /> : <TwoFactor me={{ totpEnabled: false, twoFactorRequired: true }} onChanged={onDone} />}
    </main>
  );
}
