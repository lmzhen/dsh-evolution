import { Component, type ErrorInfo, type ReactNode } from 'react'

export class ErrorBoundary extends Component<{ readonly fallback: (retry: () => void) => ReactNode; readonly children: ReactNode; readonly onError?: (error: Error) => void }, { readonly failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('evolution-ui: view render failed', error, info.componentStack)
    this.props.onError?.(error)
  }
  override render(): ReactNode {
    if (this.state.failed) return this.props.fallback(() => { this.setState({ failed: false }) })
    return this.props.children
  }
}
