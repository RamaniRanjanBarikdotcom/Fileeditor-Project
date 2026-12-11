import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const api = fileURLToPath(new URL('../apps/api/src/', import.meta.url));
const products = path.join(api, 'products');
const inside = (parent, target) => target === parent || target.startsWith(parent + path.sep);

async function* sources(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* sources(file);
    if (entry.isFile() && /\.[cm]?tsx?$/.test(file)) yield file;
  }
}

let errors = 0;
for await (const file of sources(products)) {
  const product = path.relative(products, file).split(path.sep)[0];
  const owner = path.join(products, product);
  const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
  function inspect(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = node.moduleReference.expression;
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('.')) {
      const target = path.resolve(path.dirname(file), specifier.text);
      if (inside(path.join(api, 'core'), target) || inside(products, target) && !inside(owner, target)) {
        const { line } = source.getLineAndCharacterOfPosition(specifier.getStart(source));
        console.error(`${path.relative(process.cwd(), file)}:${line + 1} no-restricted-imports ${specifier.text}`);
        errors++;
      }
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}
if (errors) process.exitCode = 1;
