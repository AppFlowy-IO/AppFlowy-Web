import { FormulaError } from '../errors';
import { FormulaFunctionSpec } from '../registry';
import { EMPTY, FormulaType, isListType, isPageType, text, typeToString, unifyTypes } from '../values';

export const pageFunctions: FormulaFunctionSpec[] = [
  {
    name: 'prop',
    category: 'page',
    signature: 'page.prop(name)',
    description: 'Reads a property of a related row. Use current inside map or filter to read each row.',
    examples: [
      { expression: 'prop("Tasks").map(current.prop("Hours")).sum()', result: 'total hours of all tasks' },
      { expression: 'prop("Tasks").filter(current.prop("Done")).length()', result: 'number of completed tasks' },
      { expression: 'prop("Project").first().prop("Status")', result: 'status of the first project' },
    ],
    params: [],
    returnType: 'any',
    lazy: true,
    check: (args, ctx, position) => {
      const [receiver, name] = args;

      if (args.length !== 2 || name.kind !== 'string') {
        throw new FormulaError('prop() expects a single property name in quotes', position);
      }

      const type = ctx.infer(receiver);

      if (isPageType(type)) {
        const targets = typeof type.page === 'string' ? [type.page] : type.page;
        let result: FormulaType | null = 'any';

        for (const id of targets) {
          const field = ctx.getPagePropType?.(id, name.value, name.position) ?? 'any';

          if (result !== null) result = unifyTypes(result, field);
        }

        return result ?? 'any';
      }

      if (type === 'any' || type === 'empty') return 'any';
      if (isListType(type) && isPageType(type.list)) {
        throw new FormulaError(
          `prop() reads one page, got a list of pages; use map(current.prop("${name.value}")) or first()`,
          receiver.position
        );
      }

      throw new FormulaError(`prop() expects a page, got ${typeToString(type)}`, receiver.position);
    },
    impl: (_args, ctx, [receiver, name]) => {
      const page = ctx.evaluate(receiver);

      if (page.type !== 'page' || name.kind !== 'string') return EMPTY;
      return ctx.getPageProp?.(page, name.value, name.position) ?? EMPTY;
    },
  },
  {
    name: 'id',
    category: 'page',
    signature: 'id(page?)',
    description: 'Returns the id of the current row or of a related row.',
    examples: [
      { expression: 'id()', result: '"a1b2c3..."' },
      { expression: 'prop("Tasks").map(current.id())', result: 'ids of the related tasks' },
    ],
    params: [{ name: 'page', type: { page: '' }, optional: true }],
    returnType: 'text',
    impl: ([page], ctx) => {
      if (!page) return text(ctx.rowId ?? '');
      return page.type === 'page' ? text(page.rowId) : EMPTY;
    },
  },
];
