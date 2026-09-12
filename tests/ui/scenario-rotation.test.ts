import assert from 'node:assert/strict';
import test from 'node:test';

import { isScenarioRotationBlocked } from '../../lib/scenario-rotation';

const idleGuard = {
  animating: false,
  hovered: false,
  focused: false,
  paused: false,
  reducedMotion: false,
  pressing: false,
};

void test('idle carousel state allows an automatic page swap', () => {
  assert.equal(isScenarioRotationBlocked(idleGuard), false);
});

void test('a press in progress blocks the swap so the click cannot detach', () => {
  assert.equal(
    isScenarioRotationBlocked({ ...idleGuard, pressing: true }),
    true,
  );
});

void test('hover, focus, pause, reduced motion, and animation still block the swap', () => {
  assert.equal(
    isScenarioRotationBlocked({ ...idleGuard, hovered: true }),
    true,
  );
  assert.equal(
    isScenarioRotationBlocked({ ...idleGuard, focused: true }),
    true,
  );
  assert.equal(isScenarioRotationBlocked({ ...idleGuard, paused: true }), true);
  assert.equal(
    isScenarioRotationBlocked({ ...idleGuard, reducedMotion: true }),
    true,
  );
  assert.equal(
    isScenarioRotationBlocked({ ...idleGuard, animating: true }),
    true,
  );
});
