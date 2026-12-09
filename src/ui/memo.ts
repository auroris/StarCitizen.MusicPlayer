// A component drawn again only when one of its props changes (by identity):
// preact/compat's memo without compat, which would change how every element
// is made.
import { Component, h, type ComponentType } from "preact";

export function memo<P extends object>(render: ComponentType<P>) {
  return class Memo extends Component<P> {
    shouldComponentUpdate(next: P) {
      const now = this.props as Record<string, unknown>, then = next as Record<string, unknown>;
      for (const key in then) if (then[key] !== now[key]) return true;
      for (const key in now) if (!(key in then)) return true;
      return false;
    }
    render(props: P) {
      return h(render, props);
    }
  };
}
