'use client';

import { useEffect, useRef, useState } from 'react';
import { measureWelcome, nextPage } from '@/lib/welcome';

export function Welcome() {
  const [next, setNext] = useState<string | null>(null), [paid, setPaid] = useState(false), began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    const order = new URLSearchParams(window.location.search).get('paid'), to = nextPage(order);
    setPaid(!!order); setNext(to);
    measureWelcome(order).finally(() => window.location.replace(to));
  }, []);
  return (
    <section className="s-wrap py-24 text-center">
      <h1>{paid ? 'Thank you' : 'Welcome to UBOS'}</h1>
      <p>{paid ? 'We are confirming your payment and opening your Billing page.' : 'Your organization is ready. We are opening it now.'}</p>
      {next && <a className="s-btn" href={next}>Open UBOS</a>}
    </section>
  );
}
