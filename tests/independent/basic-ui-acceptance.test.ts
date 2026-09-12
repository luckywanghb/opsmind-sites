import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as ts from 'typescript';

import { SettingsWorkspace } from '../../components/settings/SettingsWorkspace';
import { SCENARIO_CATALOG } from '../../lib/scenarios';

const chatSourceUrl = new URL(
  '../../components/opsmind/ChatWorkspace.tsx',
  import.meta.url,
);
const settingsSourceUrl = new URL(
  '../../components/settings/SettingsWorkspace.tsx',
  import.meta.url,
);
const globalsSourceUrl = new URL('../../app/globals.css', import.meta.url);

type Source = {
  fileName: string;
  text: string;
  ast: ts.SourceFile;
};

async function readSource(url: URL): Promise<Source> {
  const text = await readFile(url, 'utf8');
  const fileName = url.pathname;
  return {
    fileName,
    text,
    ast: ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  };
}

function walk<T extends ts.Node>(
  node: ts.Node,
  predicate: (candidate: ts.Node) => candidate is T,
): T[] {
  const matches: T[] = [];
  const visit = (candidate: ts.Node) => {
    if (predicate(candidate)) matches.push(candidate);
    ts.forEachChild(candidate, visit);
  };
  visit(node);
  return matches;
}

function nodeText(node: ts.Node, source: Source): string {
  return node.getText(source.ast);
}

function propertyName(node: ts.PropertyName, source: Source): string | null {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node)) return node.text;
  return nodeText(node, source);
}

function literalValue(
  expression: ts.Expression | undefined,
): string | number | null {
  if (!expression) return null;
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return expression.text;
  }
  if (ts.isNumericLiteral(expression)) return Number(expression.text);
  return null;
}

function variableInitializer(
  source: Source,
  name: string,
): ts.Expression | undefined {
  for (const declaration of walk(source.ast, ts.isVariableDeclaration)) {
    if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
      return declaration.initializer;
    }
  }
  return undefined;
}

function functionDeclaration(
  source: Source,
  name: string,
): ts.FunctionDeclaration {
  const declaration = walk(source.ast, ts.isFunctionDeclaration).find(
    (item) => item.name?.text === name,
  );
  assert.ok(declaration, `${name} function exists`);
  return declaration;
}

function callName(call: ts.CallExpression): string | null {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  if (ts.isPropertyAccessExpression(call.expression)) {
    return call.expression.name.text;
  }
  return null;
}

function callsNamed(
  root: ts.Node,
  name: string,
  source?: Source,
): ts.CallExpression[] {
  return walk(root, ts.isCallExpression).filter((call) => {
    if (callName(call) !== name) return false;
    if (!source) return true;
    return nodeText(call, source).length > 0;
  });
}

function hasIdentifier(root: ts.Node, name: string): boolean {
  return walk(root, ts.isIdentifier).some(
    (identifier) => identifier.text === name,
  );
}

function hasReturn(root: ts.Node): boolean {
  return walk(root, ts.isReturnStatement).length > 0;
}

function jsxTagName(
  element: ts.JsxElement | ts.JsxSelfClosingElement,
  source: Source,
): string {
  return (
    ts.isJsxElement(element) ? element.openingElement.tagName : element.tagName
  ).getText(source.ast);
}

function jsxAttributes(
  element: ts.JsxElement | ts.JsxSelfClosingElement,
): ts.JsxAttributes {
  return ts.isJsxElement(element)
    ? element.openingElement.attributes
    : element.attributes;
}

function jsxElements(
  source: Source,
  tagName: string,
): (ts.JsxElement | ts.JsxSelfClosingElement)[] {
  return walk(
    source.ast,
    (node): node is ts.JsxElement | ts.JsxSelfClosingElement =>
      (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) &&
      jsxTagName(node, source) === tagName,
  );
}

function jsxAttribute(
  element: ts.JsxElement | ts.JsxSelfClosingElement,
  name: string,
): ts.JsxAttribute | undefined {
  return jsxAttributes(element).properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  );
}

function jsxAttributeExpression(
  attribute: ts.JsxAttribute | undefined,
): ts.Expression | undefined {
  if (!attribute?.initializer) return undefined;
  if (ts.isJsxExpression(attribute.initializer)) {
    return attribute.initializer.expression;
  }
  return ts.isStringLiteral(attribute.initializer)
    ? attribute.initializer
    : undefined;
}

function jsxStringAttribute(
  element: ts.JsxElement | ts.JsxSelfClosingElement,
  name: string,
): string | null {
  return literalValue(jsxAttributeExpression(jsxAttribute(element, name))) as
    | string
    | null;
}

function arrowHandler(
  element: ts.JsxElement | ts.JsxSelfClosingElement,
  name: string,
): ts.ArrowFunction {
  const expression = jsxAttributeExpression(jsxAttribute(element, name));
  assert.ok(
    expression && ts.isArrowFunction(expression),
    `${name} handler exists`,
  );
  return expression;
}

function callWithName(
  expression: ts.Node | undefined,
  name: string,
): ts.CallExpression | undefined {
  if (!expression) return undefined;
  return callsNamed(expression, name)[0];
}

function callArgumentText(
  call: ts.CallExpression | undefined,
  index: number,
  source: Source,
): string | null {
  const argument = call?.arguments[index];
  if (!argument) return null;
  let unwrapped = argument;
  while (
    ts.isAsExpression(unwrapped) ||
    ts.isTypeAssertionExpression(unwrapped) ||
    ts.isParenthesizedExpression(unwrapped)
  ) {
    unwrapped = unwrapped.expression;
  }
  return nodeText(unwrapped, source);
}

function sourcePropertyAccesses(root: ts.Node, source: Source): string[] {
  return walk(root, ts.isPropertyAccessExpression).map((access) =>
    nodeText(access, source),
  );
}

function extractRenderedAnchorHrefs(html: string): string[] {
  const hrefs: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const open = html.indexOf('<a', cursor);
    if (open < 0) break;
    const next = html[open + 2];
    if (next !== '>' && !/\s/u.test(next ?? '')) {
      cursor = open + 2;
      continue;
    }
    const close = html.indexOf('>', open + 2);
    if (close < 0) break;
    const end = html.indexOf('</a>', close + 1);
    if (end < 0) break;

    const tag = html.slice(open + 2, close);
    let index = 0;
    let href: string | null = null;
    while (index < tag.length) {
      while (/\s/u.test(tag[index] ?? '')) index += 1;
      const nameStart = index;
      while (index < tag.length && !/[\s=]/u.test(tag[index] ?? '')) {
        index += 1;
      }
      const name = tag.slice(nameStart, index);
      while (/\s/u.test(tag[index] ?? '')) index += 1;
      if (tag[index] !== '=') {
        while (index < tag.length && !/\s/u.test(tag[index] ?? '')) index += 1;
        continue;
      }
      index += 1;
      while (/\s/u.test(tag[index] ?? '')) index += 1;
      const quote = tag[index];
      if (quote !== '"' && quote !== "'") {
        while (index < tag.length && !/\s/u.test(tag[index] ?? '')) index += 1;
        continue;
      }
      index += 1;
      const valueStart = index;
      while (index < tag.length && tag[index] !== quote) index += 1;
      if (name === 'href') href = tag.slice(valueStart, index);
      index += 1;
    }
    if (href) hrefs.push(href);
    cursor = end + 4;
  }

  return hrefs;
}

function chunkScenarios(size: number): (typeof SCENARIO_CATALOG.cases)[] {
  const groups: (typeof SCENARIO_CATALOG.cases)[] = [];
  for (let index = 0; index < SCENARIO_CATALOG.cases.length; index += size) {
    groups.push(SCENARIO_CATALOG.cases.slice(index, index + size));
  }
  return groups;
}

function rotatePage(
  page: number,
  direction: number,
  pageCount: number,
): number {
  return (page + direction + pageCount) % pageCount;
}

void test('rendered settings navigation exposes query-only anchors including the experiment entry', async () => {
  const settings = await readSource(settingsSourceUrl);
  const sectionItems = variableInitializer(settings, 'sectionItems');
  assert.ok(sectionItems && ts.isArrayLiteralExpression(sectionItems));

  const sectionIds = sectionItems.elements.map((element) => {
    assert.ok(ts.isObjectLiteralExpression(element));
    const id = element.properties.find(
      (property): property is ts.PropertyAssignment =>
        ts.isPropertyAssignment(property) &&
        propertyName(property.name, settings) === 'id',
    );
    assert.ok(id, 'each settings section has an id');
    return literalValue(id.initializer);
  });
  assert.deepEqual(sectionIds, [
    'knowledge',
    'prompts',
    'models',
    'experiments',
    'feedback',
  ]);
  assert.equal(sectionIds.includes('experiments'), true);

  const rendered = renderToStaticMarkup(React.createElement(SettingsWorkspace));
  const renderedHrefs = extractRenderedAnchorHrefs(rendered);
  assert.deepEqual(renderedHrefs, [
    '/',
    ...sectionIds.map((section) => `/settings?tab=${section}`),
  ]);
  for (const href of renderedHrefs.slice(1)) {
    const url = new URL(href, 'https://opsmind.test');
    assert.equal(url.pathname, '/settings');
    assert.notEqual(url.searchParams.get('tab'), null);
    assert.equal(url.hash, '');
  }
  assert.equal(rendered.includes('tab=experiments'), true);
  assert.equal(settings.text.includes('用于试验'), true);
  assert.equal(settings.text.includes('void onUseForExperiment'), false);
});

void test('home settings anchors are native JSX anchors with stable tab URLs', async () => {
  const chat = await readSource(chatSourceUrl);
  const importsNextLink = walk(chat.ast, ts.isImportDeclaration).some(
    (declaration) => literalValue(declaration.moduleSpecifier) === 'next/link',
  );
  assert.equal(importsNextLink, false);

  const hrefs = jsxElements(chat, 'a')
    .map((element) => jsxStringAttribute(element, 'href'))
    .filter((href): href is string => href !== null);
  assert.deepEqual(hrefs, [
    '/settings?tab=knowledge',
    '/settings?tab=prompts',
    '/settings?tab=models',
  ]);
  for (const href of hrefs) {
    const url = new URL(href, 'https://opsmind.test');
    assert.equal(url.pathname, '/settings');
    assert.deepEqual([...url.searchParams.keys()], ['tab']);
    assert.equal(url.hash, '');
  }
});

void test('settings sub-navigation has a browser fallback and a guarded client draft path', async () => {
  const settings = await readSource(settingsSourceUrl);
  const hrefFunction = functionDeclaration(settings, 'settingsSectionHref');
  const returned = walk(hrefFunction, ts.isReturnStatement)[0];
  assert.ok(
    returned?.expression && ts.isTemplateExpression(returned.expression),
  );
  assert.equal(returned.expression.head.text, '/settings?tab=');
  const hrefExpression = returned.expression.templateSpans[0]?.expression;
  assert.ok(hrefExpression && ts.isCallExpression(hrefExpression));
  assert.equal(callName(hrefExpression), 'encodeURIComponent');
  assert.equal(callArgumentText(hrefExpression, 0, settings), 'section');

  const navAnchor = jsxElements(settings, 'a').find(
    (element) =>
      jsxAttributeExpression(jsxAttribute(element, 'href'))?.kind ===
        ts.SyntaxKind.Identifier &&
      nodeText(
        jsxAttributeExpression(jsxAttribute(element, 'href'))!,
        settings,
      ) === 'href',
  );
  assert.ok(navAnchor, 'settings section map renders href={href}');
  const handler = arrowHandler(navAnchor, 'onClick');
  assert.ok(callWithName(handler, 'preventDefault'));
  assert.ok(callWithName(handler, 'setSection'));
  const replaceState = callWithName(handler, 'replaceState');
  assert.ok(replaceState);
  assert.equal(
    nodeText(replaceState!.expression, settings),
    'window.history.replaceState',
  );
  assert.equal(callArgumentText(replaceState, 2, settings), 'href');

  const eventProperties = new Set(
    sourcePropertyAccesses(handler, settings)
      .filter((access) => access.startsWith('event.'))
      .map((access) => access.slice('event.'.length)),
  );
  for (const property of [
    'button',
    'metaKey',
    'ctrlKey',
    'shiftKey',
    'altKey',
  ]) {
    assert.equal(
      eventProperties.has(property),
      true,
      `modifier guard includes event.${property}`,
    );
  }

  const queryConstruction = walk(settings.ast, ts.isNewExpression).find(
    (expression) =>
      nodeText(expression.expression, settings) === 'URLSearchParams' &&
      hasIdentifier(expression, 'search'),
  );
  assert.ok(queryConstruction, 'settings reads the browser query');
  const tabRead = callsNamed(settings.ast, 'get').find(
    (call) => callArgumentText(call, 0, settings) === "'tab'",
  );
  assert.ok(tabRead, 'settings reads ?tab');
  assert.ok(
    callsNamed(settings.ast, 'some').some((call) =>
      hasIdentifier(call, 'requestedSection'),
    ),
    'tab is checked against the section allow-list',
  );
  assert.ok(
    callsNamed(settings.ast, 'setSection').some(
      (call) => callArgumentText(call, 0, settings) === 'requestedSection',
    ),
  );

  const initialKnowledge = callsNamed(settings.ast, 'useState').some(
    (call) => callArgumentText(call, 0, settings) === "'knowledge'",
  );
  assert.equal(initialKnowledge, true);
});

void test('scenario catalog order produces deterministic three-case rotation pages', async () => {
  const chat = await readSource(chatSourceUrl);
  const pageSize = literalValue(
    variableInitializer(chat, 'SCENARIO_PAGE_SIZE'),
  );
  assert.equal(pageSize, 3);
  assert.equal(SCENARIO_CATALOG.cases.length >= 6, true);

  const groups = chunkScenarios(Number(pageSize));
  assert.equal(groups.length, Math.ceil(SCENARIO_CATALOG.cases.length / 3));
  assert.equal(
    groups.every((group) => group.length <= 3),
    true,
  );
  assert.deepEqual(groups.flat(), [...SCENARIO_CATALOG.cases]);

  const forward = [0];
  for (let index = 1, current = 0; index <= groups.length; index += 1) {
    current = rotatePage(current, 1, groups.length);
    forward.push(current);
  }
  assert.deepEqual(
    forward,
    Array.from(
      { length: groups.length + 1 },
      (_, index) => index % groups.length,
    ),
  );
  const backward = [0];
  for (let index = 1, current = 0; index <= groups.length; index += 1) {
    current = rotatePage(current, -1, groups.length);
    backward.push(current);
  }
  assert.deepEqual(backward, [
    0,
    groups.length - 1,
    groups.length - 2,
    ...Array.from(
      { length: groups.length - 2 },
      (_, index) => groups.length - 3 - index,
    ),
  ]);

  const emptyConversation = functionDeclaration(chat, 'EmptyConversation');
  const sliceCall = walk(emptyConversation, ts.isCallExpression).find(
    (call) => callName(call) === 'slice' && call.arguments.length === 2,
  );
  assert.ok(sliceCall, 'scenario groups slice the catalog');
  assert.equal(
    callArgumentText(sliceCall, 1, chat),
    'index + SCENARIO_PAGE_SIZE',
  );
});

void test('scenario controls pause on hover and focus, keep manual order, and honor reduced motion', async () => {
  const chat = await readSource(chatSourceUrl);
  const emptyConversation = functionDeclaration(chat, 'EmptyConversation');
  const list = jsxElements(chat, 'section').find(
    (element) =>
      jsxAttributeExpression(jsxAttribute(element, 'ref')) &&
      nodeText(jsxAttributeExpression(jsxAttribute(element, 'ref'))!, chat) ===
        'scenarioPickerRef',
  );
  assert.ok(list, 'scenario picker owns interaction listeners');

  const listenerEffect = callsNamed(emptyConversation, 'useEffect').find(
    (call) =>
      callsNamed(call, 'addEventListener').some((listener) =>
        ['pointerenter', 'pointerleave', 'focusin', 'focusout'].some(
          (eventName) =>
            callArgumentText(listener, 0, chat) === `'${eventName}'`,
        ),
      ),
  );
  assert.ok(listenerEffect, 'scenario picker installs hover/focus listeners');
  const listenerEvents = new Map(
    callsNamed(listenerEffect!, 'addEventListener').map((call) => [
      callArgumentText(call, 0, chat),
      callArgumentText(call, 1, chat),
    ]),
  );
  assert.equal(listenerEvents.get("'pointerenter'"), 'handlePointerEnter');
  assert.equal(listenerEvents.get("'pointerleave'"), 'handlePointerLeave');
  assert.equal(listenerEvents.get("'focusin'"), 'handleFocusIn');
  assert.equal(listenerEvents.get("'focusout'"), 'handleFocusOut');
  const listenerFunctions = walk(
    listenerEffect!.arguments[0]!,
    ts.isVariableDeclaration,
  );
  const pointerEnter = listenerFunctions.find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'handlePointerEnter',
  );
  const pointerLeave = listenerFunctions.find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'handlePointerLeave',
  );
  const focusIn = listenerFunctions.find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'handleFocusIn',
  );
  const focusOut = listenerFunctions.find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'handleFocusOut',
  );
  assert.equal(
    callArgumentText(
      callWithName(pointerEnter?.initializer, 'setScenarioHoverState'),
      0,
      chat,
    ),
    'true',
  );
  assert.equal(
    callArgumentText(
      callWithName(pointerLeave?.initializer, 'setScenarioHoverState'),
      0,
      chat,
    ),
    'false',
  );
  assert.equal(
    callArgumentText(
      callWithName(focusIn?.initializer, 'setScenarioFocusState'),
      0,
      chat,
    ),
    'true',
  );
  assert.ok(focusOut);
  const blurProperties = sourcePropertyAccesses(focusOut!.initializer!, chat);
  assert.equal(blurProperties.includes('picker.contains'), true);
  assert.equal(blurProperties.includes('event.relatedTarget'), true);

  const previous = jsxElements(chat, 'button').find(
    (element) => jsxStringAttribute(element, 'aria-label') === '上一组场景',
  );
  const next = jsxElements(chat, 'button').find(
    (element) => jsxStringAttribute(element, 'aria-label') === '下一组场景',
  );
  assert.ok(previous && next);
  assert.equal(
    callArgumentText(
      callWithName(arrowHandler(previous, 'onClick'), 'changeScenarioPage'),
      1,
      chat,
    ),
    'true',
  );
  assert.equal(
    callArgumentText(
      callWithName(arrowHandler(next, 'onClick'), 'changeScenarioPage'),
      1,
      chat,
    ),
    'true',
  );

  const scenarioQueryButton = jsxElements(chat, 'button').find((element) =>
    callsNamed(
      jsxAttributeExpression(jsxAttribute(element, 'onClick'))!,
      'handleScenarioPrompt',
    ).some((call) => callArgumentText(call, 0, chat) === 'example.query'),
  );
  assert.ok(scenarioQueryButton, 'scenario examples call the input callback');
  const promptHandler = variableInitializer(chat, 'handleScenarioPrompt');
  assert.ok(promptHandler);
  assert.ok(callWithName(promptHandler, 'onPrompt'));
  assert.equal(callsNamed(promptHandler!, 'submitMessage').length, 0);

  const pause = jsxElements(chat, 'button').find((element) => {
    const expression = jsxAttributeExpression(
      jsxAttribute(element, 'aria-label'),
    );
    return (
      expression &&
      ts.isConditionalExpression(expression) &&
      hasIdentifier(expression, 'scenarioPaused')
    );
  });
  assert.ok(pause, 'pause button exposes the current state');
  assert.equal(
    nodeText(jsxAttributeExpression(jsxAttribute(pause, 'onClick'))!, chat),
    'toggleScenarioPaused',
  );

  const reducedMotion = callsNamed(emptyConversation, 'matchMedia').find(
    (call) =>
      callArgumentText(call, 0, chat)?.includes(
        'prefers-reduced-motion: reduce',
      ),
  );
  assert.ok(reducedMotion, 'reduced-motion media preference is observed');

  const changeDeclaration = walk(
    emptyConversation,
    ts.isVariableDeclaration,
  ).find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'changeScenarioPage',
  );
  assert.ok(
    changeDeclaration?.initializer &&
      ts.isCallExpression(changeDeclaration.initializer),
  );
  const changeCallback = changeDeclaration!.initializer.arguments[0];
  assert.ok(changeCallback && ts.isArrowFunction(changeCallback));
  const manualBranch = walk(changeCallback, ts.isIfStatement).find(
    (statement) => hasIdentifier(statement.expression, 'manual'),
  );
  assert.ok(manualBranch, 'manual controls have a direct page-change branch');
  assert.ok(callWithName(manualBranch!.thenStatement, 'setScenarioPage'));
  assert.ok(
    callWithName(manualBranch!.thenStatement, 'cancelScenarioTransition'),
  );
  assert.equal(callsNamed(manualBranch!.thenStatement, 'setTimeout').length, 0);
  const automaticGuard = walk(changeCallback, ts.isIfStatement).find(
    (statement) =>
      hasIdentifier(statement.expression, 'rotationBlocked') &&
      hasReturn(statement.thenStatement),
  );
  assert.ok(
    automaticGuard,
    'reduced motion and interaction state bypass automatic rotation',
  );
  const rotationBlockedGuard = walk(
    changeCallback,
    ts.isVariableDeclaration,
  ).find(
    (declaration) =>
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'rotationBlocked',
  );
  assert.ok(
    rotationBlockedGuard?.initializer &&
      ts.isArrowFunction(rotationBlockedGuard.initializer),
    'the rotation guard bundles every blocking interaction state',
  );
  for (const state of [
    'scenarioAnimatingRef',
    'scenarioHoveredRef',
    'scenarioFocusedRef',
    'scenarioPausedRef',
    'scenarioReducedMotionRef',
    'scenarioPressingRef',
  ]) {
    assert.equal(
      hasIdentifier(rotationBlockedGuard!.initializer!, state),
      true,
    );
  }

  const intervalEffect = callsNamed(emptyConversation, 'useEffect').find(
    (call) => callsNamed(call, 'setInterval').length > 0,
  );
  assert.ok(intervalEffect, 'automatic rotation uses an interval effect');
  const intervalCallback = callsNamed(intervalEffect!, 'setInterval')[0];
  assert.equal(
    callArgumentText(intervalCallback, 1, chat),
    'SCENARIO_ROTATION_DELAY_MS',
  );
  assert.equal(
    callArgumentText(
      callsNamed(intervalCallback, 'changeScenarioPage')[0],
      0,
      chat,
    ),
    '1',
  );
  const effectGuard = (intervalEffect!.arguments[0] as ts.ArrowFunction).body;
  for (const state of [
    'scenarioPaused',
    'scenarioReducedMotion',
    'scenarioInteracting',
    'scenarioPageCount',
  ]) {
    assert.equal(
      hasIdentifier(effectGuard, state),
      true,
      `interval guard includes ${state}`,
    );
  }

  const phaseCalls = callsNamed(emptyConversation, 'setScenarioPhase').map(
    (call) => callArgumentText(call, 0, chat),
  );
  assert.equal(phaseCalls.includes("'fading-out'"), true);
  assert.equal(phaseCalls.includes("'fading-in'"), true);
});

void test('scenario CSS provides fade phases and a reduced-motion override', async () => {
  const globals = await readFile(globalsSourceUrl, 'utf8');
  assert.equal(globals.includes('@keyframes opsmind-scenario-fade-out'), true);
  assert.equal(globals.includes('@keyframes opsmind-scenario-fade-in'), true);
  assert.equal(globals.includes('prefers-reduced-motion: reduce'), true);
  assert.equal(globals.includes('.opsmind-scenario-list'), true);
  assert.equal(globals.includes('animation: none !important'), true);
});

void test('prompt settings explain that save is a draft and publish activates it', async () => {
  const settings = await readSource(settingsSourceUrl);
  assert.equal(
    settings.text.includes(
      '保存草稿不会立即影响运行，发布后才对后续请求生效。',
    ),
    true,
  );
  assert.equal(
    settings.text.includes('普通运行会使用当前已保存的草稿 revision'),
    false,
  );
});
