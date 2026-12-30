import { Icon } from '@/components/Icon';

/** A folder as one wide button. */
export function FolderButton({ name, note, onClick }: { name: string; note?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md border border-solid border-border bg-transparent px-3 py-2 text-left text-sm [font-family:inherit] text-foreground hover:bg-accent">
      <Icon name="folder" className="shrink-0" /><span className="min-w-0"><b className="block break-words">{name}</b>{note && <span className="block text-xs text-muted-foreground">{note}</span>}</span>
    </button>
  );
}
