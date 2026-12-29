import { FormulaError } from '../errors';
import { FormulaFunctionSpec } from '../registry';
import { EMPTY, FormulaType, isListType, isPageType, pageOf, text, typeToString, unifyTypes } from '../values';

export const pageFunctions: FormulaFunctionSpec[] = [
  {
    name: 'prop',
    category: 'page',
    signature: 'page.prop(name)',
    description: 'Reads a property of a related row. Use current inside map or filter to read each row.',
    descriptionKey: 'grid.formula.help.prop',
    examples: [
      {
        expression: 'prop("Tasks").map(current.prop("Hours")).sum()',
        result: 'total hours of all tasks',
        resultKey: 'grid.formula.help.totalHours',
      },
      {
        expression: 'prop("Tasks").filter(current.prop("Done")).length()',
        result: 'number of completed tasks',
        resultKey: 'grid.formula.help.completedTasks',
      },
      {
        expression: 'prop("Project").first().prop("Status")',
        result: 'status of the first project',
        resultKey: 'grid.formula.help.projectStatus',
      },
    ],
    params: [],
    returnType: 'any',
    lazy: true,
    check: (args, ctx, position) => {
      const [receiver, name] = args;

      if (args.length !== 2 || name.kind !== 'string') {
        throw new FormulaError(
          {
            key: 'grid.formula.related.quotedName',
            message: 'prop() expects a single property name in quotes',
          },
          position
        );
      }

      const type = ctx.infer(receiver);

      if (isPageType(type)) {
        let result: FormulaType | null = 'any';

        for (const { databaseId, path } of type.page) {
          const field = ctx.getPagePropType?.(databaseId, name.value, name.position, path) ?? 'any';

          if (result !== null) result = unifyTypes(result, field);
        }

        return result ?? 'any';
      }

      if (type === 'any' || type === 'empty') return 'any';
      if (isListType(type) && isPageType(type.list)) {
        throw new FormulaError(
          {
            key: 'grid.formula.related.pageList',
            message: `prop() reads one page, got a list of pages; use map(current.prop("${name.value}")) or first()`,
            args: { name: name.value },
          },
          receiver.position
        );
      }

      const actual = typeToString(type);

      throw new FormulaError(
        {
          key: 'grid.formula.related.pageType',
          message: `prop() expects a page, got ${actual}`,
          args: { actual },
        },
        receiver.position
      );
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
    descriptionKey: 'grid.formula.help.id',
    examples: [
      { expression: 'id()', result: '"a1b2c3..."' },
      {
        expression: 'prop("Tasks").map(current.id())',
        result: 'ids of the related tasks',
        resultKey: 'grid.formula.help.taskIds',
      },
    ],
    params: [{ name: 'page', type: pageOf(''), optional: true }],
    returnType: 'text',
    impl: ([page], ctx) => {
      if (!page) return text(ctx.rowId ?? '');
      return page.type === 'page' ? text(page.rowId) : EMPTY;
    },
  },
];
