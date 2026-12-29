import { BlockType, MathEquationBlockData } from '@/application/types';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';
import { ParsedBlock } from '@/components/editor/parsers/types';
import { unwrapMathMarkdown } from '@/components/editor/utils/math-markdown';

export function parseEquationResponse(markdown: string): ParsedBlock[] {
  const convert = (block: ParsedBlock): ParsedBlock => {
    if (
      block.type === BlockType.CodeBlock &&
      /^(latex|tex|math)$/i.test((block.data as { language: string }).language)
    ) {
      return {
        type: BlockType.EquationBlock,
        data: { formula: unwrapMathMarkdown(block.text).trim() } as MathEquationBlockData,
        text: '',
        formats: [],
        children: [],
      };
    }

    return { ...block, children: block.children.map(convert) };
  };

  return parseMarkdown(markdown).map(convert);
}

export function extractGeneratedEquation(markdown: string): string | undefined {
  const blocks = parseEquationResponse(markdown);
  const equations = blocks
    .filter((block) => block.type === BlockType.EquationBlock)
    .map((block) => (block.data as { formula: string }).formula)
    .filter((formula) => formula.trim());

  if (equations.length) return equations.join('\n');
  const inline = blocks
    .flatMap((block) =>
      block.formats.filter((format) => format.type === 'formula').map((format) => format.data?.formula)
    )
    .filter(Boolean);

  // Prose mentioning a variable is not a replacement equation.
  return inline.length === 1 && blocks.length === 1 && blocks[0].text.trim() === '$' ? inline[0] : undefined;
}
