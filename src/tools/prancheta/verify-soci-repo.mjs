import assert from "node:assert/strict";
import http from "node:http";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const modulePath = (file) => path.join(root, file);
const modules = new Map();

function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const source = fs.readFileSync(file, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  modules.set(file, module);
  const req = (name) => {
    if (name.includes("supabase")) return { supabase: {} };
    const resolved = path.resolve(path.dirname(file), name);
    return load(path.extname(resolved) ? resolved : `${resolved}.ts`);
  };
  const run = new Function("exports", "module", "require", output);
  run(module.exports, module, req);
  return module.exports;
}

// Minimal in-memory mock soci server
const subaccountFiles = new Map([
  ["sub-acme", [
    {
      id: "doc-1",
      name: "Acme Post Feed",
      format: "instagram-feed",
      width: 1080,
      height: 1080,
      size_bytes: 512,
      thumbnail: "data:image/png;base64,mock",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      document: { version: 1, name: "Acme Post Feed", pages: [], nodes: {}, images: {} }
    }
  ]],
  ["sub-beta", []]
]);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const ws = url.searchParams.get("workspace") || "demo";
  const json = (data, code = 200) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };

  const getBody = async () => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  };

  if (!subaccountFiles.has(ws)) subaccountFiles.set(ws, []);
  const files = subaccountFiles.get(ws);

  if (url.pathname === "/api/workspaces") {
    return json({ workspaces: [{ id: "sub-acme", name: "Acme Studio" }, { id: "sub-beta", name: "Beta Corp" }] });
  }

  if (url.pathname === "/api/prancheta/files" && req.method === "GET") {
    return json({ files });
  }

  if (url.pathname === "/api/prancheta/file" && req.method === "GET") {
    const id = url.searchParams.get("id");
    const file = files.find(f => f.id === id);
    if (!file) return json({ error: "Not found" }, 404);
    return json(file);
  }

  if (url.pathname === "/api/prancheta/save" && req.method === "POST") {
    const body = await getBody();
    let file = files.find(f => f.id === body.id);
    if (file) {
      Object.assign(file, body, { updated_at: new Date().toISOString() });
    } else {
      file = {
        id: body.id || `doc-${Date.now()}`,
        name: body.name || "Sem título",
        document: body.document,
        thumbnail: body.thumbnail || null,
        size_bytes: body.size_bytes || 100,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      files.unshift(file);
    }
    return json({ id: file.id, file });
  }

  if (url.pathname === "/api/prancheta/delete" && req.method === "POST") {
    const body = await getBody();
    const idx = files.findIndex(f => f.id === body.id);
    if (idx !== -1) files.splice(idx, 1);
    return json({ ok: true, files });
  }

  if (url.pathname === "/api/prancheta/export-media" && req.method === "POST") {
    return json({ ok: true, fileId: "file-media-123" });
  }

  if (url.pathname === "/api/prancheta/to-social" && req.method === "POST") {
    return json({ ok: true, postId: "post-soc-456", fileId: "file-media-123" });
  }

  if (url.pathname === "/api/prancheta/templates" && req.method === "GET") {
    return json({ templates: [{ id: "template-head-carousel", name: "Carrossel Método HEAD" }], presets: [] });
  }

  if (url.pathname === "/api/prancheta/template-use" && req.method === "POST") {
    return json({ id: "doc-tpl-1", files });
  }

  res.writeHead(404);
  res.end();
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

const { createSociPranchetaRepo } = load(modulePath("sociRepo.ts"));

try {
  // Test 1: Workspace listing
  const repoAcme = createSociPranchetaRepo({ baseUrl, workspace: "sub-acme" });
  const workspaces = await repoAcme.listWorkspaces();
  assert.equal(workspaces.length, 2);
  assert.equal(workspaces[0].id, "sub-acme");
  console.log("PASS 1: List workspaces");

  // Test 2: List files from sub-acme
  const filesAcme = await repoAcme.listFiles();
  assert.equal(filesAcme.length, 1);
  assert.equal(filesAcme[0].name, "Acme Post Feed");
  console.log("PASS 2: List files with subaccount isolation");

  // Test 3: Sub-beta is isolated
  const repoBeta = createSociPranchetaRepo({ baseUrl, workspace: "sub-beta" });
  const filesBeta = await repoBeta.listFiles();
  assert.equal(filesBeta.length, 0);
  console.log("PASS 3: Subaccount isolation verified");

  // Test 4: Create file in sub-beta
  const newDoc = { version: 1, name: "Beta Carousel", pages: [], nodes: {}, images: {} };
  const created = await repoBeta.createFile(newDoc, "data:image/png;base64,thumb");
  assert.ok(created.id);
  assert.equal(created.name, "Beta Carousel");
  assert.equal((await repoBeta.listFiles()).length, 1);
  assert.equal((await repoAcme.listFiles()).length, 1);
  console.log("PASS 4: Create file with strict subaccount boundary");

  // Test 5: Get and save file
  const loaded = await repoBeta.getFile(created.id);
  assert.equal(loaded.id, created.id);
  const updated = await repoBeta.saveFile(created.id, { ...newDoc, name: "Beta Carousel Renomeado" }, loaded.updated_at);
  assert.equal(updated.name, "Beta Carousel Renomeado");
  console.log("PASS 5: Get and save file");

  // Test 6: Export to Mídia Drive & Social Planner
  const mediaRes = await repoBeta.exportToMedia(created.id, "Beta Media");
  assert.equal(mediaRes.ok, true);
  assert.equal(mediaRes.fileId, "file-media-123");

  const socialRes = await repoBeta.sendToSocial(created.id, "Legenda do post");
  assert.equal(socialRes.ok, true);
  assert.equal(socialRes.postId, "post-soc-456");
  console.log("PASS 6: Export to Media Drive and Social Planner");

  // Test 7: Delete file
  await repoBeta.deleteFile(created.id, updated.updated_at);
  assert.equal((await repoBeta.listFiles()).length, 0);
  console.log("PASS 7: Delete file");

  console.log("\nALL 7 STEAM SOCI REPO ADAPTER TESTS PASSED!");
} finally {
  server.close();
}
