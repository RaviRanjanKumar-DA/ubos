import { useState } from 'react';
import type { SiteTexts } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { platformKey, useQueryClient } from '@ubos/ui/query';
import { errText, type Msg } from './settings';

/** The owner's own words on the website (GET/PUT /platform/v1/site-texts). A save sends only the part that changed. */
export const TEXTS_PATH = '/platform/v1/site-texts';
export interface TextsAnswer { texts: SiteTexts }
export type TextsPart = Partial<Omit<SiteTexts, 'features'>> & { feature?: { id: string; title: string; text: string } };

export function useSaveTexts() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const save = async (part: TextsPart): Promise<boolean> => {
    setBusy(true); setMsg(null);
    try {
      qc.setQueryData(platformKey(TEXTS_PATH), await platformApi<TextsAnswer>(TEXTS_PATH, { method: 'PUT', body: part }));
      setMsg({ kind: 'notice', text: 'Saved. The website shows it within 5 minutes.' });
      return true;
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); return false; } finally { setBusy(false); }
  };
  return { save, msg, busy };
}
