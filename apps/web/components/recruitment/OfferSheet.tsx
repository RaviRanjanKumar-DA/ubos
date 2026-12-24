import { istWhen } from '@/lib/ist';

/** The letter as paper: on the candidate's page and for printing. Long letters run over several pages. */
export function OfferSheet({ organization, letter, acceptedName, answeredAt }: { organization: string; letter: string; acceptedName: string | null; answeredAt: string | null }) {
  return (
    <div className="ct-paper">
      <div className="mb-6 border-0 border-b border-solid border-border pb-3 text-xl font-bold">{organization}</div>
      <div className="whitespace-pre-line break-words leading-relaxed">{letter}</div>
      {acceptedName && answeredAt && <div className="mt-8 break-inside-avoid rounded-md border border-solid border-border p-4 text-sm"><b>Accepted by {acceptedName}</b><div>{istWhen(answeredAt)} (India time), on the private page of this offer</div></div>}
    </div>
  );
}
