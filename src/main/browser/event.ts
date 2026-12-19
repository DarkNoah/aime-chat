export type Unsubscribe = () => void;

export type Event<T> = (listener: (value: T) => void) => Unsubscribe;

export class Emitter<T> {
  private listeners = new Set<(value: T) => void>();

  readonly event: Event<T> = (listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  fire(value: T) {
    for (const listener of [...this.listeners]) listener(value);
  }

  dispose() {
    this.listeners.clear();
  }
}

export function once<T>(event: Event<T>, listener: (value: T) => void) {
  const unsubscribe = event((value) => {
    unsubscribe();
    listener(value);
  });
  return unsubscribe;
}
