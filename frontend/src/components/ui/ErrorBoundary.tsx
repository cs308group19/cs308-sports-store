import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./Button";

interface Props {
  children: ReactNode;
  /** What this guards, for the message: "page" or "chat". */
  what?: "page" | "chat";
  /** When this changes (another page opened), the boundary forgets its error and tries again. */
  resetKey?: unknown;
}

interface State {
  failed: boolean;
  resetKey: unknown;
}

/**
 * SCRUM-118. A page that throws while it draws must not leave a blank screen. This shows a short
 * message with "Try again" in its place, and the header and the other pages keep working. It is
 * reset by "Try again" and whenever `resetKey` changes (the visitor opens another page).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.resetKey)
      ? null
      : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Names the failing component, not what the visitor typed.
    const name = error instanceof Error ? error.name : "Error";
    console.error(`A ${this.props.what ?? "page"} failed to draw (${name}).`, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorFallback
        what={this.props.what ?? "page"}
        retry={() => this.setState({ failed: false })}
      />
    );
  }
}

export function ErrorFallback({ what, retry }: { what: "page" | "chat"; retry: () => void }) {
  if (what === "chat") {
    return (
      <div className="boundary-chat" role="alert">
        <p>Rally ran into a problem.</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  }
  return (
    <div className="page narrow boundary-page" role="alert">
      <h1>Something went wrong on this page</h1>
      <p>It is not your fault. Try again, or go back to the home page.</p>
      <div className="boundary-actions">
        <Button onClick={retry}>Try again</Button>
        <Button variant="outline" onClick={() => window.location.assign("/")}>
          Home page
        </Button>
      </div>
    </div>
  );
}
