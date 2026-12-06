// Renders every .mmd file in this folder to an SVG next to it: npm run docs:diagrams
//
// The README and DESIGN.md show the SVGs as plain images, which display in any Markdown viewer;
// GitHub's own Mermaid rendering fails in some browsers. Edit the .mmd file, then run this.
// The labels are SVG text, not HTML (htmlLabels: false in each file), because an SVG shown as
// an image can't display HTML labels.
//
// Uses the Mermaid CLI through npx, so it isn't installed with the project: it downloads a
// headless Chrome on first use, which every `npm install` would otherwise have to fetch.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MERMAID_CLI = '@mermaid-js/mermaid-cli@12.2.0';
const folder = dirname(fileURLToPath(import.meta.url));

for (const input of readdirSync(folder).filter((name) => name.endsWith('.mmd'))) {
  const output = input.replace(/\.mmd$/, '.svg');
  process.stdout.write(`${input} -> ${output}\n`);
  // Relative names, run from this folder: on Windows npx needs a shell, and the repository's
  // path may contain spaces.
  execFileSync(
    'npx',
    ['--yes', MERMAID_CLI, '--input', input, '--output', output, '--backgroundColor', 'white'],
    { cwd: folder, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  useNaturalSize(join(folder, output));
}

// Mermaid sizes the SVG to 100% of the page, so a tall diagram shown as an image would be
// blown up to the full page width. This gives it its own size instead; viewers still shrink it
// to fit a narrow page.
function useNaturalSize(path) {
  const svg = readFileSync(path, 'utf8');
  const sized = svg.replace(/<svg\b[^>]*>/, (root) => {
    const viewBox = /viewBox="([^"]+)"/.exec(root);
    if (!viewBox) return root;
    const [, , width, height] = viewBox[1].trim().split(/\s+/).map(Number);
    return root
      .replace(/\swidth="[^"]*"/, '')
      .replace(/\sheight="[^"]*"/, '')
      .replace(/max-width:\s*[\d.]+px;?\s*/, '')
      .replace(/^<svg\b/, `<svg width="${Math.ceil(width)}" height="${Math.ceil(height)}"`);
  });
  writeFileSync(path, sized);
}
