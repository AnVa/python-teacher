// jsdom has no EventSource; the components that follow a server stream (the terminal, the program console) get this one instead.
// `send` plays one message from the server, `emit` a named event such as "clear".
export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners = new Map<string, () => void>();

  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }

  close() {
    this.closed = true;
  }

  send(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  emit(type: string) {
    this.listeners.get(type)?.();
  }
}
