export type Direction = 'undo' | 'redo';
type Step<T> = {text: string; value: T};
type Stacks<T> = Record<Direction, Step<T>[]>;

// As with the records on screen, the history is what saved plus the actions still on their way.
// A failed edit leaves Redo intact. A failed Undo never hands a queued keypress a different target.
export class ActionHistory<T> {
  private saved: Stacks<T> = {undo: [], redo: []};
  private pending = new Set<(stacks: Stacks<T>) => void>();
  private last: Promise<unknown> = Promise.resolve();

  top(direction: Direction) {
    if (!this.pending.size) return this.saved[direction].at(-1);
    const stacks = {undo: [...this.saved.undo], redo: [...this.saved.redo]};
    for (const apply of this.pending) apply(stacks);
    return stacks[direction].at(-1);
  }

  clear() {
    this.saved = {undo: [], redo: []};
    this.pending.clear();
    this.last = Promise.resolve();
  }

  private queue(step: Step<T>, saving: Promise<T | undefined>, direction: Direction, source?: Step<T>) {
    const apply = (stacks: Stacks<T>) => {
      if (source) {
        const from = stacks[direction === 'undo' ? 'redo' : 'undo'];
        if (from.at(-1) !== source) return;
        from.pop();
      } else stacks.redo.length = 0;
      const stack = stacks[direction];
      stack.push(step);
      if (stack.length > 100) stack.shift();
    };
    this.pending.add(apply);
    const ready = Promise.all([this.last, saving]).then(([, result]) => {
      if (!this.pending.delete(apply)) return;
      if (result !== undefined) {
        // The original batch may have shrunk since the person pressed Undo.
        if (source) step.text = source.text;
        step.value = result;
        apply(this.saved);
      } else if (source) {
        // A permanent refusal (such as a conflict) retires that step, without creating its inverse.
        const from = this.saved[direction === 'undo' ? 'redo' : 'undo'];
        if (from.at(-1) === source) from.pop();
      }
      return result;
    });
    this.last = ready.catch(error => { this.pending.delete(apply); return error; });
    return {step, ready};
  }

  add(text: string, preview: T, saving: Promise<T | undefined>) {
    return this.queue({text, value: preview}, saving, 'undo').step;
  }

  // Join the ordinary write queue immediately. Only the confirmed part may be sent to the server.
  move(direction: Direction, reverse: (value: T) => T, send: (preview: T, confirmed: Promise<T | undefined>) => Promise<T | undefined>) {
    const source = this.top(direction);
    if (!source) return;
    const preview = reverse(source.value);
    const confirmed = this.last.then(error => {
      if (this.saved[direction].at(-1) === source) return reverse(source.value);
      if (error instanceof Error) throw error;
    });
    return this.queue({text: source.text, value: preview}, send(preview, confirmed), direction === 'undo' ? 'redo' : 'undo', source);
  }
}
