'use client';

import { useEffect, useState } from 'react';

/**
 * Brand logo on a white tile (white in the dark theme too, so dark logos stay visible).
 * Logos are public/integrations/<catalogue key>.webp, 144 x 144. See docs/INTEGRATION_LOGOS.md to add one.
 * The first letters of the name show only when a logo file is missing.
 */
export function IntegrationIcon({ id, name, size = 48 }: { id: string; name: string; size?: number }) {
  const [missing, setMissing] = useState(false);
  useEffect(() => setMissing(false), [id]);
  if (missing) {
    return (
      <span className="int-icon mono" style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden="true">
        {name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase()}
      </span>
    );
  }
  const logo = Math.round(size * 0.75);
  return (
    <span className="int-icon" style={{ width: size, height: size }} aria-hidden="true">
      <img src={`/integrations/${id}.webp`} alt="" width={logo} height={logo} loading="lazy" decoding="async" onError={() => setMissing(true)} />
    </span>
  );
}
