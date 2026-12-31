import {
  $createTextNode,
  DecoratorNode,
  type LexicalEditor,
  type NodeKey,
  type SerializedLexicalNode,
} from 'lexical';
import { FileImage, X } from 'lucide-react';
import { type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLexicalEditable } from '@lexical/react/useLexicalEditable';
import { FileIcon } from '../components/file-icon';

export type Attachment = {
  file?: File;
  name: string;
  mediaType: string;
  path: string;
  url?: string;
  key: string;
};

function InlineFile({
  attachment,
  remove,
}: {
  attachment: Attachment;
  remove: () => void;
}) {
  const { t } = useTranslation();
  const editable = useLexicalEditable();
  const label = t('floating_assistant.remove_file', { name: attachment.name });
  return (
    <button
      type="button"
      disabled={!editable}
      aria-label={label}
      title={label}
      className="group mx-0.5 inline-grid size-6 cursor-pointer place-items-center rounded-md bg-foreground/10 align-middle text-foreground hover:text-destructive focus-visible:outline-2"
      onMouseDown={(event) => event.preventDefault()}
      onClick={remove}
    >
      <span
        aria-hidden="true"
        className="group-hover:hidden group-focus-visible:hidden"
      >
        {attachment.mediaType.startsWith('image/') ? (
          <FileImage className="size-4" />
        ) : (
          <FileIcon
            filePath={attachment.name.toLowerCase()}
            className="size-4"
          />
        )}
      </span>
      <X className="hidden size-4 group-hover:block group-focus-visible:block" />
    </button>
  );
}

// Keep the attachment on the editor node so undo, deletion and reordering
// always operate on the same attachment that will be sent.
export class InlineFileNode extends DecoratorNode<ReactElement> {
  readonly attachment: Attachment;

  static getType() {
    return 'floating-assistant-file';
  }

  static clone(node: InlineFileNode) {
    return new InlineFileNode(node.attachment, node.getKey());
  }

  // Serialized clipboard data cannot restore access to a native file.
  static importJSON(node: SerializedLexicalNode & { filename?: string }) {
    return $createTextNode(node.filename ?? '');
  }

  exportJSON() {
    return { ...super.exportJSON(), filename: this.attachment.name };
  }

  constructor(attachment: Attachment, key?: NodeKey) {
    super(key);
    this.attachment = attachment;
  }

  createDOM() {
    const span = document.createElement('span');
    span.dataset.attachment = this.attachment.name;
    return span;
  }

  updateDOM(previous: InlineFileNode) {
    return previous.attachment !== this.attachment;
  }

  getTextContent() {
    return this.attachment.name;
  }

  decorate(editor: LexicalEditor) {
    return (
      <InlineFile
        attachment={this.attachment}
        remove={() => {
          editor.update(() => {
            this.selectPrevious();
            this.remove();
          });
          editor.focus();
        }}
      />
    );
  }
}
