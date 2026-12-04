/**
 * The llms.txt of the SSR image: api/_lib/llms-txt.ts renders it from the two
 * files beside this module.
 *
 * The files are not in `public/`: a static host would serve them as they are,
 * with the `{{origin}}` placeholder unfilled.
 */

import fs from 'fs';
import path from 'path';

import { renderLlmsTxt as render } from '../api/_lib/llms-txt';

/**
 * Builds the llms.txt of the site the request was sent to.
 *
 * @param host - The request's Host header, with or without a port.
 * @returns The file's text, or null when the host cannot be used in a link.
 * @throws When the file cannot be read.
 */
export const renderLlmsTxt = (host: string | null): string | null =>
  render(host, (fileName) => fs.readFileSync(path.join(__dirname, fileName), 'utf8'));
