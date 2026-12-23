import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

export function load(path, imports, globals = {}) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, Buffer, Response, global: {}, ...globals,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), "Unexpected import: " + name);
      return imports[name];
    },
  });
  return exports;
}
