import type { MouseEditMessage, MousePreviewMessage } from '../../../src/shared/protocol';

type Position = MousePreviewMessage['atomPositions'][number];

/** Track the newest host reply and keep a reversible cache of the affected visual sites. */
export class MouseBridge {
  private request = 0;
  private readonly initial = new Map<string, Position>();

  constructor(
    private readonly post: (message: MouseEditMessage) => void,
    private readonly read: (id: string) => Position | null,
    private readonly display: (positions: Position[]) => void,
    private readonly report: (reason: string) => void,
  ) {}

  edit(edit: MouseEditMessage['edit'], finish: boolean): void {
    this.post({ command: 'mouseEdit', request: ++this.request, edit, finish });
  }

  preview(message: MousePreviewMessage): void {
    if (message.request !== this.request) return;
    if (message.error) {
      this.cancel();
      this.report(message.error);
      return;
    }
    for (const atom of message.atomPositions) {
      if (!this.initial.has(atom.id)) {
        const origin = this.read(atom.id);
        if (origin) this.initial.set(atom.id, origin);
      }
    }
    this.display(message.atomPositions);
  }

  cancel(): void {
    if (this.initial.size) this.display([...this.initial.values()]);
    this.reset();
  }

  reset(): void {
    this.request++;
    this.initial.clear();
  }
}
