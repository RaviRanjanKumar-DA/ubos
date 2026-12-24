'use client';

import { useState } from 'react';
import { Stars } from '@/components/surveys/Stars';
import { Card, Field } from '@/components/ui';
import { t } from '@/lib/i18n';
import { ReplyBox } from './ReplyBox';

/** For whoever has not connected Google: paste a review, get a reply to copy. */
export function PasteReview() {
  const [stars, setStars] = useState(5), [text, setText] = useState('');
  return (
    <Card title={t('Write a reply to a review')}>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-sm">{t('Copy a review from Google, let AI write the reply, and paste it at Google.')}</p>
        <Stars value={stars} onPick={setStars} name="pasted" label={t('Stars')} />
        <Field label={t('Text of the review')}><textarea className="input" rows={3} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <ReplyBox stars={stars} text={text} aiOn />
      </div>
    </Card>
  );
}
