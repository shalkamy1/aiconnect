// The rows of chips a chat shows: the files of the question being written, above the field, each with its
// remove button and, on a model that does not read it, a note; and the files of a question sent, beside it,
// whose images open in the lightbox. A file of a conversation taken back from an earlier page has no data left,
// so its chip shows its name and size with no preview.

import { useState } from 'react';
import { readsAttachment } from '@tensorpass/aiconnect/attachments';
import type { PreparedAttachment } from '@tensorpass/aiconnect/attachments';
import type { ReadableParts } from '@tensorpass/aiconnect';
import { useModuleCopy } from '../../../ModuleCopyContext.ts';
import { AttachmentChip } from './AttachmentChip.tsx';
import { Lightbox } from './Lightbox.tsx';
import type { Attachments } from './useAttachments.ts';

export interface ComposerAttachmentsProps {
  attachments: Attachments;
  reads: ReadableParts;
  // The name of the account that answers, which the note on a file it does not read names. While the name
  // is empty, no file carries the note.
  account: string;
}

export function ComposerAttachments({ attachments, reads, account }: ComposerAttachmentsProps) {
  const { moduleMessages } = useModuleCopy();
  if (attachments.items.length === 0) {
    return null;
  }
  const unread = moduleMessages.imageUnread.replaceAll('{account}', account);
  const unreadNote = (kind: (typeof attachments.items)[number]['kind']) => (
    account && !readsAttachment(kind, reads) ? unread : undefined
  );
  return (
    <>
      <ul className="aic-chips" aria-label={moduleMessages.attach}>
        {attachments.items.map((item) => (
          <AttachmentChip key={item.id} name={item.name} size={item.size} kind={item.kind}
            preview={item.kind === 'image' ? item.prepared?.part.url : undefined} reading={!item.prepared}
            note={unreadNote(item.kind)} onRemove={() => attachments.remove(item.id)} />
        ))}
      </ul>
      {attachments.items.some((item) => unreadNote(item.kind)) ? (
        <p className="aic-chips-note" aria-hidden="true">{unread}</p>
      ) : null}
    </>
  );
}

export interface QuestionAttachmentsProps {
  attachments: PreparedAttachment[];
}

export function QuestionAttachments({ attachments }: QuestionAttachmentsProps) {
  const [open, setOpen] = useState<number | null>(null);
  const images = attachments.filter((item) => item.kind === 'image' && item.part.url)
    .map((item) => ({ url: item.part.url, name: item.name }));
  return (
    <>
      <ul className="aic-chips aic-question-chips">
        {attachments.map((item, index) => {
          const image = item.part.url ? images.findIndex((entry) => entry.url === item.part.url) : -1;
          return (
            <AttachmentChip key={`${item.name}-${index}`} name={item.name} size={item.size} kind={item.kind}
              preview={item.kind === 'image' ? item.part.url : undefined}
              onOpen={image === -1 ? undefined : () => setOpen(image)} />
          );
        })}
      </ul>
      {open === null ? null : <Lightbox images={images} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}
