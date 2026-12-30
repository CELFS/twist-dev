import { typescript as ts, type Checker, type Node } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';
import { scriptPath, scriptProject, type ScriptRead } from './script-project.ts';

type Project = Awaited<ReturnType<typeof scriptProject>>;
type Link = { module: string; name: string };
export interface Definition {
  start: number; end: number; path: string; lineNumber: number; column: number;
}

function binding(checker: Checker, declaration?: Node, member?: string): Link | undefined {
  if (!declaration) return;
  if (ts.isExportAssignment(declaration) && declaration.expression && ts.isIdentifier(declaration.expression)) {
    const local = checker.getSymbolAtLocation(declaration.expression)?.declarations?.[0];
    if (!local || ts.isExportAssignment(local)) return;
    declaration = local;
  }
  if (ts.isExportSpecifier(declaration) && !declaration.parent.parent.moduleSpecifier) {
    const local = checker.getExportSpecifierLocalTargetSymbol(declaration)?.declarations?.[0];
    if (!local || ts.isExportSpecifier(local)) return;
    declaration = local;
  }
  let name: string | undefined;
  if (ts.isImportOrExportSpecifier(declaration)) name = (declaration.propertyName ?? declaration.name)?.text;
  else if (ts.isImportClause(declaration)) name = 'default';
  else if (ts.isNamespaceImport(declaration) || ts.isNamespaceExport(declaration)) name = member ?? '';
  else return;
  let owner = declaration.parent;
  while (owner && !ts.isImportDeclaration(owner) && !ts.isExportDeclaration(owner)) owner = owner.parent;
  const module = owner?.moduleSpecifier?.text;
  if (module && name !== undefined) return { module, name };
}

function reference(checker: Checker, node: Node) {
  if (ts.isImportOrExportSpecifier(node.parent)) return binding(checker, node.parent);
  let member: string | undefined;
  while (node.parent && ((ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
    (ts.isQualifiedName(node.parent) && node.parent.right === node))) {
    member = node.text;
    node = (node.parent.expression ?? node.parent.left)!;
  }
  if (ts.isImportTypeNode(node.parent)) {
    const module = node.parent.argument?.literal?.text;
    if (module && node.text) return { module, name: node.text };
  }
  const symbol = ts.isShorthandPropertyAssignment(node.parent) ?
    checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
  const declaration = symbol?.declarations?.[0];
  const type = declaration?.type?.typeName;
  if (member && type && ts.isIdentifier(type))
    return binding(checker, checker.getSymbolAtLocation(type)?.declarations?.[0]);
  return binding(checker, declaration, member);
}

// Only follow imports belonging to this binding. A barrel may expose the name through another barrel.
async function follow(project: Project, from: string, link: Link, visited: Set<string>): Promise<boolean> {
  const path = await project.resolve(from, link.module);
  if (!path) return false;
  const key = JSON.stringify([path, link.name]);
  if (visited.has(key)) return false;
  visited.add(key);
  const service = project.service();
  const stars: string[] = [];
  try {
    const program = service.getProgram()!;
    const file = program.getSourceFile(path)!;
    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(file);
    const named = symbol && checker.getExportsOfModule(symbol).find(item => item.name === link.name);
    if (named) {
      const next = binding(checker, named.declarations?.[0]);
      return next ? follow(project, path, next, visited) : true;
    }
    for (const statement of file.statements) {
      if (ts.isExportDeclaration(statement) && !statement.exportClause && statement.moduleSpecifier?.text)
        stars.push(statement.moduleSpecifier.text);
    }
  } finally { service.dispose(); }
  for (const module of stars) {
    if (await follow(project, path, { module, name: link.name }, visited)) return true;
  }
  return false;
}

export async function scriptDefinition(path: string, text: string, offset: number, read: ScriptRead): Promise<Definition | undefined> {
  const project = await scriptProject(path, text, read);
  let service = project.service();
  try {
    const program = service.getProgram()!;
    const file = program.getSourceFile(path)!;
    const node = ts.getTouchingPropertyName(file, offset);
    const start = node.getStart(), end = node.end;
    if (offset < start || offset > end || !node.parent) return;
    if (ts.isStringLiteralLike(node) && (ts.isModuleSpecifierLike(node) || ts.isExportDeclaration(node.parent) ||
      (ts.isLiteralTypeNode(node.parent) && ts.isImportTypeNode(node.parent.parent)))) {
      const target = await project.resolve(path, node.text!);
      if (target) return { start, end, path: target, lineNumber: 1, column: 1 };
      return;
    }
    if (!ts.isIdentifier(node)) return;
    const link = reference(program.getTypeChecker(), node);
    if (link) {
      await follow(project, path, link, new Set());
      service.dispose();
      service = project.service();
    }
    let definition = service.getDefinitionAtPosition(path, start)?.[0];
    // A shorthand property can resolve to its import binding before the exported declaration.
    if (definition?.kind === 'alias' && !definition.failedAliasResolution)
      definition = service.getDefinitionAtPosition(definition.fileName, definition.textSpan.start)?.[0];
    if (!definition || definition.failedAliasResolution || definition.kind === 'alias' || definition.kind === 'script') return;
    const target = scriptPath(definition.fileName);
    if (!target || !project.files.has(target) || (target === path && definition.textSpan.start === start)) return;
    const source = service.getProgram()!.getSourceFile(target)!;
    const { line, character } = source.getLineAndCharacterOfPosition(definition.textSpan.start);
    return { start, end, path: target, lineNumber: line + 1, column: character + 1 };
  } finally { service.dispose(); }
}
