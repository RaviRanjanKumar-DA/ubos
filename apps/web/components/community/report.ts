import { askText } from '@ubos/ui/Dialogs';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { failText, onPost, type Place } from './types';

/** Asks what is wrong and tells the team. Returns what to say afterwards, or null when it was called off. */
export async function askReport(place: Place, postId: string, commentId: string | null = null): Promise<string | null> {
  const reason = await askText(t('What is wrong with it? Only the team sees who reported.'));
  if (!reason?.trim()) return null;
  try { await portalApi(place.org, onPost(place, postId, '/report'), { method: 'POST', body: { reason, commentId } }); return t('Thank you. The team will look at it.'); } catch (e) { return failText(e); }
}
