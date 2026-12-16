'use client';

// The dialog itself lives in the shared package (packages/ui); this app adds its screen translations.
import { DialogHost as SharedDialogHost } from '@ubos/ui/Dialogs';
import { t } from '@/lib/i18n';

export { askConfirm, askText } from '@ubos/ui/Dialogs';

export function DialogHost() {
  return <SharedDialogHost t={(text) => t(text)} />;
}
