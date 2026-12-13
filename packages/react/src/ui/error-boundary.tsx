import { Component, type ErrorInfo, type ReactNode } from "react";

export type ToolUIErrorBoundaryProps = {
  children?: ReactNode;
  fallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  onError?: ((error: Error, info: ErrorInfo) => void) | undefined;
  resetKey?: string | undefined;
};

type ToolUIErrorBoundaryState = {
  error: Error | undefined;
  prevResetKey: string | undefined;
};

/**
 * Isolates a rendered generative UI widget so runtime render errors degrade to a fallback
 * instead of crashing the surrounding chat transcript.
 */
export class ToolUIErrorBoundary extends Component<
  ToolUIErrorBoundaryProps,
  ToolUIErrorBoundaryState
> {
  override state: ToolUIErrorBoundaryState = {
    error: undefined,
    prevResetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(error: unknown): Partial<ToolUIErrorBoundaryState> {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  static getDerivedStateFromProps(
    props: ToolUIErrorBoundaryProps,
    state: ToolUIErrorBoundaryState,
  ): Partial<ToolUIErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      return {
        error: undefined,
        prevResetKey: props.resetKey,
      };
    }

    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private readonly reset = (): void => {
    this.setState({ error: undefined });
  };

  override render(): ReactNode {
    const { error } = this.state;

    if (error !== undefined) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback(error, this.reset);
      }

      return (
        <div data-ui-component="error-boundary" role="alert">
          {error.message}
        </div>
      );
    }

    return this.props.children;
  }
}
