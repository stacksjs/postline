/** Keep keyboard focus in the same view when a retry hides or disables its button. */
export function retryWorkspaceRequest(target: HTMLElement | null | undefined, request: () => unknown): void {
  target?.focus()
  void request()
}
