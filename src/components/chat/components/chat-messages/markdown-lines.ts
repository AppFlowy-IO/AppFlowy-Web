/** Visit prose lines, leaving fenced and indented code intact. Return null to omit a line. */
export function mapMarkdownLines(
  markdown: string,
  transform: (line: string, index: number, lines: readonly string[]) => string | null
): string {
  let fenceCharacter = '';
  let fenceLength = 0;
  const lines = markdown.split('\n');

  return lines
    .map((line, index) => {
      const fenceMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);

      if (fenceCharacter) {
        const closingFence = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*\r?$/);

        if (closingFence && closingFence[1][0] === fenceCharacter && closingFence[1].length >= fenceLength) {
          fenceCharacter = '';
          fenceLength = 0;
        }

        return line;
      }

      if (fenceMatch) {
        fenceCharacter = fenceMatch[1][0];
        fenceLength = fenceMatch[1].length;
        return line;
      }

      if (/^(?: {4}|\t)/.test(line)) {
        return line;
      }

      return transform(line, index, lines);
    })
    .filter((line) => line !== null)
    .join('\n');
}
