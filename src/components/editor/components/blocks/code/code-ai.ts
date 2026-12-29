import { BlockType } from '@/application/types';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';

export function extractGeneratedCode(markdown: string): { text: string; language: string } | undefined {
  const blocks = parseMarkdown(markdown).filter((block) => block.type === BlockType.CodeBlock);

  // Multiple unrelated snippets need a follow-up instruction, not concatenation.
  if (blocks.length !== 1 || !blocks[0].text.trim()) return;
  return { text: blocks[0].text, language: (blocks[0].data as { language: string }).language };
}
