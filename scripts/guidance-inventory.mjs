#!/usr/bin/env node
/**
 * Lists every route, and every control on the screens behind it, from the source.
 *
 *   node scripts/guidance-inventory.mjs [output folder]
 *
 * Writes routes.csv, controls.csv and empty-states.csv (default: docs/contextual-guidance/inventory).
 * Static reading only: it opens no database and starts no app. "Nearby help" means text the
 * script can see beside a control, so a blank is a place to look, not proof that help is missing.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "docs/contextual-guidance/inventory"));
const rel = (file) => path.relative(ROOT, file).split(path.sep).join("/");

// ---- Reading files ---------------------------------------------------------
const parsed = new Map();
function read(file) {
  if (!parsed.has(file)) parsed.set(file, ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return parsed.get(file);
}
function resolve(from, spec) {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return [base, base + ".tsx", base + ".ts", path.join(base, "index.ts"), path.join(base, "index.tsx")].find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? null;
}
const walk = (node, visit) => { visit(node); ts.forEachChild(node, (child) => walk(child, visit)); };

/** The file that really holds an exported name, looking through index files. */
function home(file, name, seen = new Set()) {
  if (!file || seen.has(file)) return file;
  seen.add(file);
  for (const s of read(file).statements) {
    if (!ts.isExportDeclaration(s) || !s.moduleSpecifier) continue;
    const to = resolve(file, s.moduleSpecifier.text);
    if (!to) continue;
    if (!s.exportClause) { const found = home(to, name, seen); if (found && found !== to) return found; continue; }
    const hit = ts.isNamedExports(s.exportClause) && s.exportClause.elements.find((e) => e.name.text === name);
    if (hit) return home(to, (hit.propertyName ?? hit.name).text, seen);
  }
  return file;
}
const importsOf = new Map();
function imports(file) {
  if (importsOf.has(file)) return importsOf.get(file);
  const found = new Set();
  for (const s of read(file).statements) {
    if (!ts.isImportDeclaration(s) || s.importClause?.isTypeOnly) continue;
    const to = resolve(file, s.moduleSpecifier.text);
    if (!to || !/\.tsx$|index\.ts$/.test(to)) continue;
    const names = s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) ? s.importClause.namedBindings.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : [];
    if (names.length) names.forEach((n) => found.add(home(to, n))); else found.add(to);
  }
  importsOf.set(file, [...found].filter((f) => f.endsWith(".tsx")));
  return importsOf.get(file);
}
/** Shared building blocks hold no screen content of their own. */
const isBlock = (file) => /src\/components\/(ui|ui-kit)\//.test(rel(file));
function screenFiles(entry) {
  const seen = new Set(), queue = [entry];
  while (queue.length) { const f = queue.pop(); if (!f || seen.has(f) || isBlock(f)) continue; seen.add(f); queue.push(...imports(f)); }
  return seen;
}

// ---- Routes ----------------------------------------------------------------
const APP = path.join(SRC, "App.tsx"), app = read(APP), components = new Map(), loaders = new Map();
const dynamicImport = (node) => { let spec = null; walk(node, (n) => { if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) spec = n.arguments[0].text; }); return spec; };
for (const s of app.statements) {
  if (ts.isImportDeclaration(s)) {
    const to = resolve(APP, s.moduleSpecifier.text), c = s.importClause;
    if (!to || !c) continue;
    if (c.name) components.set(c.name.text, to);
    if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) components.set(e.name.text, home(to, (e.propertyName ?? e.name).text));
  } else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) {
    if (!d.initializer) continue;
    const name = d.name.text, spec = dynamicImport(d.initializer);
    if (ts.isArrowFunction(d.initializer) && spec) { loaders.set(name, spec); continue; }
    let from = spec, wanted = null;
    walk(d.initializer, (n) => { if (ts.isIdentifier(n) && loaders.has(n.text)) from = loaders.get(n.text); if (ts.isStringLiteral(n) && /^[A-Z]\w+$/.test(n.text)) wanted ??= n.text; });
    // A component picked by a build setting: list the one used when the setting is absent.
    if (!from && ts.isConditionalExpression(d.initializer) && ts.isIdentifier(d.initializer.whenFalse)) { components.set(name, components.get(d.initializer.whenFalse.text)); continue; }
    if (from) { const file = resolve(APP, from); components.set(name, wanted ? home(file, wanted) : file); }
  }
}
const GUARDS = { ProtectedRoute: "signed in", AdminRoute: "admin", SuperAdminRoute: "super admin", ControlRoute: "admin", PortalRoute: "client" };
const LAYOUTS = new Set(["PlatformLayout", "AdminDeskLayout", "ControlLayout", "PortalLayout"]);
const tagOf = (n) => (ts.isJsxElement(n) ? n.openingElement : n).tagName.getText();
const attrs = (n) => (ts.isJsxElement(n) ? n.openingElement : n).attributes.properties;
const attr = (n, name) => attrs(n).find((a) => ts.isJsxAttribute(a) && a.name.getText() === name);
const isJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
const routes = [];
function readElement(expr) {
  const found = { guards: [], touch: null, desktop: null, any: null, redirect: null };
  if (!expr) return found;
  walk(expr, (n) => {
    if (!isJsx(n)) return;
    const tag = tagOf(n);
    if (GUARDS[tag]) { found.guards.push(tag === "ControlRoute" && attr(n, "requiredRole") ? "super admin" : GUARDS[tag]); return; }
    if (tag === "Navigate" || /Redirect$/.test(tag)) { found.redirect ??= tag; return; }
    if (tag === "BySize" || LAYOUTS.has(tag) || !components.has(tag)) return;
    let p = n.parent, side = "any";
    while (p && p !== expr) { if (ts.isJsxAttribute(p) && ["touch", "desktop"].includes(p.name.getText())) { side = p.name.getText(); break; } p = p.parent; }
    found[side] ??= tag;
  });
  return found;
}
function readRoutes(node, guards, base) {
  if (isJsx(node) && tagOf(node) === "Route") {
    const el = readElement(attr(node, "element")?.initializer), all = [...guards, ...el.guards], p = attr(node, "path")?.initializer?.text, index = !!attr(node, "index");
    const full = p ? (p.startsWith("/") ? p : base + "/" + p) : index ? base : null;
    if (full && (el.touch || el.desktop || el.any || el.redirect)) {
      const rank = ["super admin", "admin", "client", "signed in"].find((g) => all.includes(g)) ?? "anyone";
      const add = (layout, component) => component && routes.push({ path: full, layout, role: rank, component, file: components.get(component) });
      add("all", el.any); add("touch", el.touch); add("desktop", el.desktop);
      if (el.redirect && !el.any && !el.touch) routes.push({ path: full, layout: "all", role: all.length ? rank : "set by its target", component: "(redirect)", file: null });
    }
    if (ts.isJsxElement(node)) node.children.forEach((c) => readRoutes(c, all, p ?? base));
    return;
  }
  ts.forEachChild(node, (c) => readRoutes(c, guards, base));
}
readRoutes(app, [], "");

// ---- Controls --------------------------------------------------------------
const KIND = {
  input: "input", Input: "input", textarea: "text area", Textarea: "text area", TextInput: "input", RateInput: "input", DateInput: "date", Quantity: "input", CurrencyFields: "input group", ReasonFields: "input group",
  select: "dropdown", SelectTrigger: "dropdown", DriverSelect: "dropdown", Pick: "dropdown", Segmented: "choice", RadioGroup: "choice", ToggleGroup: "choice", RecordFilter: "choice", Switch: "switch", Checkbox: "tick box", Confirm: "tick box", Slider: "slider", Filter: "search", SearchBox: "search",
  button: "button", Button: "button", ActionButton: "button", Act: "button",
};
const tidy = (s) => s.replace(/\s+/g, " ").trim();
function textOf(node) {
  const out = [];
  const visit = (n) => {
    if (ts.isJsxText(n)) out.push(n.text);
    else if (ts.isJsxAttribute(n)) return;
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (!ts.isBinaryExpression(n.parent) || n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken) out.push(" " + n.text + " "); }
    else if (ts.isTemplateExpression(n)) out.push(n.head.text + "…" + n.templateSpans.map((s) => s.literal.text).join("…"));
    else if (isJsx(n) && KIND[tagOf(n)] && n !== node) return;
    else ts.forEachChild(n, visit);
  };
  if (ts.isJsxElement(node)) node.children.forEach(visit); else visit(node);
  return tidy(out.join(" "));
}
const value = (a) => !a ? "" : !a.initializer ? "yes" : ts.isStringLiteral(a.initializer) ? a.initializer.text : tidy(a.initializer.expression ? (textOf(a.initializer.expression) || "{" + a.initializer.expression.getText() + "}") : "");
const source = (a) => !a ? "" : !a.initializer ? "yes" : tidy(a.initializer.expression?.getText() ?? a.initializer.text ?? "").slice(0, 240);
const HELP_PROPS = ["hint", "description", "help", "helpText", "reason", "locked"], HELP_CLASS = /text-muted|ag-was|ag-say|ag-lock|ag-need|hint|help|text-xs/;
const isHelp = (n) => isJsx(n) && !KIND[tagOf(n)] && (["small", "FormDescription", "LockText", "Hint"].includes(tagOf(n)) || (["p", "span"].includes(tagOf(n)) && HELP_CLASS.test(source(attr(n, "className")))));
function describe(node, ids) {
  const own = ["aria-label", "label", "title"].map((k) => value(attr(node, k))).find(Boolean);
  let label = own || "", help = attr(node, "aria-describedby") ? "described-by" : HELP_PROPS.filter((p) => attr(node, p)).join(" ");
  if (!label && ["button", "tick box"].includes(KIND[tagOf(node)])) label = textOf(node);
  const id = source(attr(node, "id"));
  if (!label && id && ids.has(id)) label = ids.get(id);
  let p = node.parent, up = 0;
  while (p && up < 6) {
    if (isJsx(p)) {
      up++;
      const tag = tagOf(p);
      if (!label && (tag === "Field" || attr(p, "label"))) label = value(attr(p, "label"));
      if (!label && /^(label|Label)$/.test(tag)) label = textOf(p);
      if (!label && up <= 2) { const l = p.children?.find((c) => isJsx(c) && /^(label|Label|FormLabel)$/.test(tagOf(c))); if (l) label = textOf(l); }
      if (!help && up <= 2 && p.children?.some((c) => { if (isHelp(c)) return true; if (!ts.isJsxExpression(c) || !c.expression) return false; let hit = false; walk(c.expression, (n) => { if (isHelp(n)) hit = true; }); return hit; })) help = "text beside it";
      if (!help) { const by = HELP_PROPS.find((x) => attr(p, x)); if (by && up <= 2) help = by + " on its container"; }
      if (!help && up > 2 && /^(ControlSection|Card|FormSection)$/.test(tag) && (attr(p, "description") || attr(p, "hint"))) help = "section text only";
    }
    p = p.parent;
  }
  const hint = value(attr(node, "placeholder"));
  if (!label && hint) label = "(placeholder only) " + hint;
  return { label: label.slice(0, 160), help };
}
function options(node) {
  const list = [], opts = attr(node, "options");
  if (opts) return source(opts);
  walk(node, (n) => { if (isJsx(n) && /^(option|SelectItem|RadioGroupItem)$/.test(tagOf(n))) list.push(textOf(n) || "(from data)"); });
  return [...new Set(list)].join(" | ");
}
const WRITES = /payRpc|supabase|mutate|\.rpc\(|\.insert\(|\.update\(|\.delete\(|\.upsert\(|functions\.invoke|void action\.run|onConfirm|save|approve|submit/i;
const HANDLERS = ["onClick", "onChange", "onCheckedChange", "onValueChange", "onSubmit"];
const EMPTY = /^(No |Nothing |None |Every |You have no |There are no |Not )/;
const files = new Map();
function inspect(file) {
  if (files.has(file)) return files.get(file);
  const s = read(file), controls = [], empties = [], flags = new Set(), ids = new Map();
  const line = (n) => s.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  walk(s, (n) => { if (isJsx(n) && /^(label|Label)$/.test(tagOf(n)) && attr(n, "htmlFor")) ids.set(source(attr(n, "htmlFor")), textOf(n)); });
  walk(s, (n) => {
    if (ts.isStringLiteral(n) && /^[A-Z_]+_ENABLED$/.test(n.text)) flags.add(n.text);
    if (!isJsx(n)) return;
    const tag = tagOf(n), kind = KIND[tag];
    if (kind) {
      if (tag === "SelectTrigger") { let p = n.parent; while (p && !(isJsx(p) && tagOf(p) === "Select")) p = p.parent; n._root = p; }
      const handler = HANDLERS.map((h) => source(attr(n, h))).filter(Boolean).join(" ");
      const start = ["defaultValue", "defaultChecked"].map((k) => source(attr(n, k))).find(Boolean) ?? "";
      controls.push({ line: line(n), kind, tag, ...describe(n, ids), options: options(n._root ?? n).slice(0, 400), start, disabled: source(attr(n, "disabled")), acts: kind === "button" && WRITES.test(handler) ? "may save or send" : "" });
    } else if (/^Empty|EmptyState$|^OfflineListState$|^ListLoadError$|^Failed$/.test(tag)) empties.push({ line: line(n), tag, text: (value(attr(n, "title")) || value(attr(n, "message")) || value(attr(n, "noun")) || textOf(n)).slice(0, 200) });
    else if (/^(p|span|div|td)$/.test(tag) && ts.isJsxElement(n)) { const t = textOf(n); if (EMPTY.test(t) && t.length < 200 && !n.children.some(isJsx)) empties.push({ line: line(n), tag, text: t }); }
    if (attr(n, "empty")) empties.push({ line: line(n), tag, text: value(attr(n, "empty")).slice(0, 200) });
  });
  files.set(file, { controls, empties, flags: [...flags] });
  return files.get(file);
}

// ---- Output ----------------------------------------------------------------
const used = new Map();
for (const r of routes) if (r.file) for (const f of screenFiles(r.file)) (used.get(f) ?? used.set(f, []).get(f)).push(r);
const csv = (rows) => rows.map((r) => r.map((v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; }).join(",")).join("\n") + "\n";
const where = (list) => { const paths = [...new Set(list.map((r) => r.path + (r.layout === "all" ? "" : ` [${r.layout}]`)))]; return paths.length > 6 ? `${paths.slice(0, 6).join("; ")}; and ${paths.length - 6} more` : paths.join("; "); };
const LEAST = ["anyone", "client", "signed in", "admin", "super admin"], least = (list) => LEAST.find((l) => list.some((r) => r.role === l));
const ordered = [...used.keys()].sort((a, b) => rel(a).localeCompare(rel(b)));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "routes.csv"), csv([["path", "layout", "minimum role", "component", "file", "screen files", "controls", "controls with nearby help", "empty states", "feature switches"], ...routes.map((r) => {
  const parts = r.file ? [...screenFiles(r.file)].map(inspect) : [], all = parts.flatMap((p) => p.controls);
  return [r.path, r.layout, r.role, r.component, r.file ? rel(r.file) : "", parts.length, all.length, all.filter((c) => c.help).length, parts.flatMap((p) => p.empties).length, [...new Set(parts.flatMap((p) => p.flags))].join(" ")];
})]));
const controls = ordered.flatMap((f) => inspect(f).controls.map((c) => ({ ...c, file: rel(f), routes: used.get(f) })));
fs.writeFileSync(path.join(OUT, "controls.csv"), csv([["file", "line", "kind", "label", "options", "starting value", "disabled when", "effect", "nearby help", "least privileged route role", "routes"], ...controls.map((c) => [c.file, c.line, c.kind, c.label, c.options, c.start, c.disabled, c.acts, c.help, least(c.routes), where(c.routes)])]));
const empties = ordered.flatMap((f) => inspect(f).empties.map((e) => ({ ...e, file: rel(f), routes: used.get(f) })));
fs.writeFileSync(path.join(OUT, "empty-states.csv"), csv([["file", "line", "element", "text", "routes"], ...empties.map((e) => [e.file, e.line, e.tag, e.text, where(e.routes)])]));

const count = (list, key) => Object.entries(list.reduce((n, x) => ({ ...n, [key(x)]: (n[key(x)] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
const area = (c) => c.file.replace(/^src\/(features\/control\/desktop\/[^/]+|features\/[^/]+|[^/]+)\/.*$/, "$1");
const locked = controls.filter((c) => c.disabled);
console.log(JSON.stringify({ paths: new Set(routes.map((r) => r.path)).size, screens: routes.filter((r) => r.file).length, files: ordered.length, controls: controls.length, kinds: count(controls, (c) => c.kind), withHelp: controls.filter((c) => c.help).length, sectionOnly: controls.filter((c) => c.help === "section text only").length,
  noLabel: controls.filter((c) => !c.label).length, placeholderOnly: controls.filter((c) => c.label.startsWith("(placeholder only)")).length, disabled: locked.length, disabledWithHelp: locked.filter((c) => c.help).length, empties: empties.length, areas: count(controls, area) }, null, 1));
