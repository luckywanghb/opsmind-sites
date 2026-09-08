import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DESKTOP_INSPECTOR_BREAKPOINT,
  shouldRenderInspectorSheet,
} from '../../hooks/use-inspector-viewport';

void test('the sheet is rendered only below the desktop inspector breakpoint', () => {
  assert.equal(DESKTOP_INSPECTOR_BREAKPOINT, 1280);
  assert.equal(shouldRenderInspectorSheet(true, false), true);
  assert.equal(shouldRenderInspectorSheet(true, true), false);
  assert.equal(shouldRenderInspectorSheet(false, false), false);
});
