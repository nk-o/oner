/** What a message on its way is known by. The server names it (`id`) once it has it, and `failed` says why it does not. */
type Outgoing = {operation: string; room: string; thread?: number; id: number; failed?: string};

// A message shows in its conversation from the press on Send until a page of the history holds it.
export class Outbox<T extends Outgoing> {
  list: readonly T[];
  private deliver: (message: T) => Promise<Partial<T>>;
  private changed: () => void;
  private turns = new Map<string, Promise<void>>();

  constructor(deliver: (message: T) => Promise<Partial<T>>, changed: () => void, left: readonly T[] = []) {
    this.deliver = deliver;
    this.changed = changed;
    this.list = left;
  }

  private set(list: readonly T[]) { this.list = list; this.changed(); }

  /** Sends a refused message again too. It keeps its operation, so one that had arrived after all is not said twice. */
  send(message: T) {
    const {operation, room, thread} = message, feed = room + ':' + thread, fresh = {...message, failed: undefined};
    this.set([...this.list.filter(m => m.operation !== operation), fresh]);
    const answer = (update: Partial<T>) => this.set(this.list.map(m => m.operation === operation ? {...m, ...update, operation} : m));
    // The server puts messages in the order they come, so in one conversation each waits for the one before it.
    const turn = (this.turns.get(feed) ?? Promise.resolve()).then(() => this.deliver(fresh))
      .then(answer, error => answer({failed: (error as Error).message} as Partial<T>));
    this.turns.set(feed, turn);
  }

  drop(operations: readonly string[]) {
    if (this.list.some(m => operations.includes(m.operation))) this.set(this.list.filter(m => !operations.includes(m.operation)));
  }
}
