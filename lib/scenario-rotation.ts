/**
 * Shared guard for the empty-conversation scenario carousel.  A page swap
 * must never start while the visitor is interacting with the current page:
 * replacing the buttons mid-press detaches the node before the click event
 * is dispatched, so the prompt fill is silently lost.
 */
export interface ScenarioRotationGuard {
  animating: boolean;
  hovered: boolean;
  focused: boolean;
  paused: boolean;
  reducedMotion: boolean;
  pressing: boolean;
}

export function isScenarioRotationBlocked(
  guard: ScenarioRotationGuard,
): boolean {
  return (
    guard.animating ||
    guard.hovered ||
    guard.focused ||
    guard.paused ||
    guard.reducedMotion ||
    guard.pressing
  );
}
