import { definePlugin, defineRule } from 'vite-plus/lint/plugins';
import type { Context, ESTree, Scope, Variable } from 'vite-plus/lint/plugins';

/**
 * The repo's own lint rules, loaded by `lint.jsPlugins` in vite.config.ts.
 *
 * `solunivo/no-class-selector`, on the desktop e2e specs: a spec finds an
 * element by its `data-testid` (or a role, a title, a `data-*` state),
 * never by a CSS class (AGENTS.md: "never select by class or color"). A
 * Tailwind class says how an element looks, so a restyle breaks the spec,
 * and a class shared by several elements finds whichever comes first.
 *
 * Without types the rule can't tell a selector from any other string
 * (`'.json'`, `'settings.json'`), so it reads the places that take one:
 * - the first argument of a DOM query (`querySelector`, `closest`, …), of
 *   the page kit's (`$.el`, `$.all`, …) and of the harness's (`locate`,
 *   `wheelBurst`, …);
 * - an argument whose parameter is named `selector`, in a function the file
 *   declares: called itself (`clickNth(selector, index)`) or run as a page
 *   function (`cdp.evaluate(boxOf, …)`, whose arguments follow `$`).
 * A selector there is a string, a template or a `const` holding one,
 * followed through the file. A selector passed on in a variable of
 * another kind, or built some other way, goes unread.
 */

/** Element methods that take a selector first. */
const DOM_QUERIES = new Set(['closest', 'matches', 'querySelector', 'querySelectorAll']);
/** The page kit's (`e2e/page.ts`), called on `$`. */
const KIT_QUERIES = new Set(['all', 'count', 'el', 'has', 'setValue', 'text', 'value']);
/** The harness's (`e2e/harness.ts`), on any receiver (`cdp`, `app.cdp`). */
const HARNESS_QUERIES = new Set([
  'clickTaskChip',
  'locate',
  'openEditor',
  'openInspector',
  'type',
  'wheelBurst',
]);
/** A class name's first character, or the escape that starts one. */
const NAME_START = /^[-_a-z\u{80}-\u{10ffff}\\]$/iu;
/** How many readings of one template are checked: each choice in a part doubles them. */
const MAX_READINGS = 16;
/** How deep a `const` or a template part is followed: `const a = b, b = a` ends. */
const MAX_DEPTH = 4;

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

/** Whether a call's first argument is a selector, by the method's name. */
const takesSelector = (callee: ESTree.Expression): boolean => {
  if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') {
    return false;
  }
  const name = callee.property.name;
  return (
    DOM_QUERIES.has(name) ||
    HARNESS_QUERIES.has(name) ||
    (KIT_QUERIES.has(name) && callee.object.type === 'Identifier' && callee.object.name === '$')
  );
};

/**
 * Whether a selector names a class: a `.` before a name, outside an
 * attribute's brackets and quotes (`[title="a.b"]`) and not escaped
 * (`#a\.b`).
 */
const namesClass = (selector: string): boolean => {
  const chars = [...selector];
  let brackets = 0;
  let quote = '';
  let escaped = false;
  for (const [index, char] of chars.entries()) {
    if (escaped) {
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (quote) {
      quote = char === quote ? '' : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '[') {
      brackets += 1;
    } else if (char === ']') {
      brackets = Math.max(0, brackets - 1);
    } else if (char === '.' && brackets === 0 && NAME_START.test(chars[index + 1] ?? '')) {
      return true;
    }
  }
  return false;
};

const variableOf = (context: Context, identifier: ESTree.IdentifierReference): Variable | null => {
  for (
    let scope: Scope | null = context.sourceCode.getScope(identifier);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(identifier.name);
    if (variable) {
      return variable;
    }
  }
  return null;
};

/** What a `const` declared once holds, or null for anything else. */
const constValue = (variable: Variable | null): ESTree.Expression | null => {
  const [definition, ...others] = variable?.defs ?? [];
  if (
    !definition ||
    others.length > 0 ||
    definition.node.type !== 'VariableDeclarator' ||
    definition.parent?.type !== 'VariableDeclaration' ||
    definition.parent.kind !== 'const'
  ) {
    return null;
  }
  return definition.node.init;
};

/** The function an expression is, or names in this file. */
const functionOf = (
  context: Context,
  node: ESTree.Argument | ESTree.Expression | undefined,
  depth = 0,
): FunctionNode | null => {
  if (node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression') {
    return node;
  }
  if (node?.type !== 'Identifier' || depth > MAX_DEPTH) {
    return null;
  }
  const variable = variableOf(context, node);
  const definition = variable?.defs[0];
  if (definition?.type === 'FunctionName' && definition.node.type === 'FunctionDeclaration') {
    return definition.node;
  }
  const value = constValue(variable);
  return value ? functionOf(context, value, depth + 1) : null;
};

const cooked = (quasi: ESTree.TemplateElement | undefined): string =>
  quasi?.value.cooked ?? quasi?.value.raw ?? '';

interface Found {
  node: ESTree.Node;
  text: string;
}

/** The strings an argument can be: its literals and templates, through `const`s. */
const stringsOf = (context: Context, node: ESTree.Expression, depth: number): Array<Found> => {
  if (depth > MAX_DEPTH) {
    return [];
  }
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? [{ node, text: node.value }] : [];
  }
  if (node.type === 'TemplateLiteral') {
    // Each part reads as what it can hold, in its place, so a dot in an
    // attribute's value stays inside its quotes (a Google calendar id is an
    // email). A part with nothing to read stands as a placeholder
    // (`.row-${id}` reads `.row-x`).
    let readings = [cooked(node.quasis[0])];
    for (const [index, part] of node.expressions.entries()) {
      const values = stringsOf(context, part, depth + 1).map(({ text }) => text);
      const tail = cooked(node.quasis[index + 1]);
      readings = readings
        .flatMap((head) => (values.length > 0 ? values : ['x']).map((value) => head + value + tail))
        .slice(0, MAX_READINGS);
    }
    return readings.map((text) => ({ node, text }));
  }
  if (node.type === 'ConditionalExpression') {
    return [
      ...stringsOf(context, node.consequent, depth + 1),
      ...stringsOf(context, node.alternate, depth + 1),
    ];
  }
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    return stringsOf(context, node.expression, depth + 1);
  }
  if (node.type === 'Identifier') {
    const value = constValue(variableOf(context, node));
    return value ? stringsOf(context, value, depth + 1) : [];
  }
  return [];
};

const noClassSelector = defineRule({
  create(context) {
    // A `const` read by several queries is reported once, where it is written.
    const reported = new Set<ESTree.Node>();
    const check = (argument: ESTree.Argument | undefined) => {
      if (!argument || argument.type === 'SpreadElement') {
        return;
      }
      for (const { node, text } of stringsOf(context, argument, 0)) {
        if (!reported.has(node) && namesClass(text)) {
          reported.add(node);
          context.report({ data: { selector: text }, messageId: 'classSelector', node });
        }
      }
    };
    return {
      CallExpression(node) {
        if (takesSelector(node.callee)) {
          check(node.arguments[0]);
        }
        // Parameter k takes argument k both ways: a helper called itself,
        // and a page function passed first, whose `$` sits where it does.
        for (const fn of [
          functionOf(context, node.callee),
          functionOf(context, node.arguments[0]),
        ]) {
          for (const [index, param] of (fn?.params ?? []).entries()) {
            if (param.type === 'Identifier' && param.name === 'selector') {
              check(node.arguments[index]);
            }
          }
        }
      },
    };
  },
  meta: {
    docs: { description: 'Find e2e elements by data-testid, never by CSS class.' },
    messages: {
      classSelector:
        'Select by data-testid (or a role, a title, a data-* state), not by class: {{selector}}',
    },
    type: 'problem',
  },
});

export default definePlugin({
  meta: { name: 'solunivo' },
  rules: { 'no-class-selector': noClassSelector },
});
