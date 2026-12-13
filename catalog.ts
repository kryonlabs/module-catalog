import { parseJson, signal } from "ziran";
import { start, poll, cancel } from "ziran/http/text";
import { open } from "ziran/sqlite/sqlite";
import type { Database } from "ziran/sqlite/sqlite";

export const GITEA = "https://git.waozi.xyz";
const API = GITEA + "/api/v1";
const REGISTRY = GITEA + "/api/packages/ziran/generic/";

export interface Module {
  name: string;
  description: string;
  searchText: string;
  url: string;
  branch: string;
  manifest: Record<string, unknown>;
  readme: string;
  native: Record<string, unknown>;
  service: Record<string, unknown>;
  ci: Record<string, unknown>;
  release: Record<string, unknown>;
  errors: string[];
  loading: number;
  detailed: boolean;
}

interface Request {
  id: number;
  url: string;
  kind: string;
  name: string;
  version: number;
}

export const modules = signal<Module[]>([]);
export const status = signal("Connecting to Gitea…");
export const busy = signal(false);
export const revision = signal(0);
let waiting: Request[] = [];
let waitingIndex = 0;
let active: Request[] = [];
let pointers: Record<string, unknown> = {};
let indexReady = false;
let lower = 0;
let upper = 0;
let generation = 1;
let repoPage = 1;
let failures = 0;
const cache = open("kryon-modules-gitea");
let cacheReady = false;
let clearCache = false;

function prepareCache(database: Database) {
  if (!cacheReady) {
    database.exec(
      "CREATE TABLE IF NOT EXISTS response (url TEXT NOT NULL UNIQUE, body TEXT NOT NULL);" +
        "CREATE TRIGGER IF NOT EXISTS limit_responses AFTER INSERT ON response " +
        "BEGIN DELETE FROM response WHERE rowid <= new.rowid - 128; END;"
    );
    cacheReady = true;
  }
  if (clearCache) {
    database.exec("DELETE FROM response");
    clearCache = false;
  }
}

function remember(database: Database | null, url: string, body: string) {
  if (database !== null && body.length <= 65536) {
    database.run("INSERT OR REPLACE INTO response (url, body) VALUES (?, ?)", [
      url,
      body
    ]);
  }
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function decode(body: string): unknown {
  const result = parseJson(body);
  return result.ok ? result.value : null;
}

function changed() {
  revision.value += 1;
}

function queue(url: string, kind: string, name = "", version = 0) {
  waiting.push({ id: -1, url: url, kind: kind, name: name, version: version });
}

let byName: Record<string, Module> = {};

export function moduleNamed(name: string): Module | null {
  return byName[":" + name] ?? null;
}

// Use the same ASCII case rules as the catalog's original substring search.
// Prepare each manifest once instead of slicing every candidate on every frame.
export function searchKey(value: string): string {
  let result = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    result +=
      code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : value.charAt(i);
  }
  return result;
}

function raw(name: string, path: string, branch: string): string {
  return API + "/repos/ziran/" + name + "/raw/" + path + "?ref=" + branch;
}

function packageRelease(item: Module) {
  const pointer = record(pointers[item.name]);
  const commit = text(pointer.commit);
  if (commit !== "") {
    item.loading += 1;
    queue(REGISTRY + item.name + "/" + commit + "/manifest.json", "release", item.name);
  }
}

export function select(item: Module) {
  if (item.detailed) {
    return;
  }
  item.detailed = true;
  item.loading += 1;
  queue(raw(item.name, "README.md", item.branch), "readme", item.name);
  const hosts = record(item.manifest.hosts);
  const kinds = ["native", "service"];
  for (let index = 0; index < kinds.length; index++) {
    const kind = kinds[index];
    const path = text(hosts[kind]);
    if (path !== "") {
      item.loading += 1;
      queue(raw(item.name, path, item.branch), kind, item.name);
    }
  }
  if (indexReady) {
    packageRelease(item);
  }
  changed();
}

function readIndex(version: number) {
  generation = version;
  queue(REGISTRY + "zx-index/" + version + "/latest.json", "index", "", version);
}

function indexResponse(
  request: Request,
  code: number,
  body: string,
  database: Database | null
) {
  if (code === 200) {
    const index = record(decode(body));
    if (index.generation !== request.version || index.format !== 1 || !index.packages) {
      failures += 1;
      status.value = "Invalid package registry index; latest versions are unknown.";
      return;
    }
    remember(database, request.url, body);
    lower = request.version;
    pointers = record(index.packages);
    if (upper === 0) {
      readIndex(lower * 2);
      return;
    }
  } else if (code === 404) {
    upper = request.version;
  } else {
    failures += 1;
    status.value =
      "Package registry request failed (HTTP " +
      code +
      "); latest versions are unknown.";
    return;
  }
  if (upper - lower > 1) {
    readIndex(Math.floor((lower + upper) / 2));
    return;
  }
  indexReady = true;
  generation = lower;
  const all = modules.value;
  for (let index = 0; index < all.length; index++) {
    if (all[index].detailed) {
      packageRelease(all[index]);
    }
  }
  changed();
}

function response(
  request: Request,
  code: number,
  body: string,
  database: Database | null = null
) {
  if (request.kind === "index") {
    indexResponse(request, code, body, database);
    return;
  }
  if (request.kind === "repos") {
    const list = decode(body);
    if (code !== 200 || !Array.isArray(list)) {
      failures += 1;
      status.value = "Could not read Gitea repositories (HTTP " + code + ").";
      return;
    }
    for (let index = 0; index < list.length; index++) {
      const repo = record(list[index]);
      if (repo.archived !== true && repo.empty !== true) {
        queue(
          raw(text(repo.name), "zx-package.json", text(repo.default_branch)),
          "manifest",
          JSON.stringify(repo)
        );
      }
    }
    if (list.length === 50) {
      repoPage += 1;
      queue(API + "/orgs/ziran/repos?limit=50&page=" + repoPage, "repos");
    }
    return;
  }
  if (request.kind === "manifest") {
    if (code === 404) {
      return;
    }
    const repo = record(decode(request.name));
    const manifest = record(decode(body));
    if (
      code !== 200 ||
      manifest.format !== 1 ||
      text(manifest.name) !== "ziran/" + text(repo.name)
    ) {
      failures += 1;
      status.value =
        "Could not inspect " +
        text(repo.name) +
        " package manifest (HTTP " +
        code +
        ").";
      return;
    }
    const item: Module = {
      name: text(repo.name),
      description: text(repo.description),
      searchText: searchKey(text(repo.name) + " " + text(repo.description)),
      url: text(repo.html_url),
      branch: text(repo.default_branch),
      manifest: manifest,
      readme: "",
      native: {},
      service: {},
      ci: {},
      release: {},
      errors: [],
      loading: 1,
      detailed: false
    };
    const all: Module[] = [];
    let inserted = false;
    for (let index = 0; index < modules.value.length; index++) {
      if (!inserted && item.name < modules.value[index].name) {
        all.push(item);
        inserted = true;
      }
      all.push(modules.value[index]);
    }
    if (!inserted) {
      all.push(item);
    }
    byName[":" + item.name] = item;
    modules.value = all;
    queue(
      API + "/repos/ziran/" + item.name + "/commits/" + item.branch + "/status",
      "ci",
      item.name
    );
    return;
  }
  const item = moduleNamed(request.name);
  if (item === null) {
    return;
  }
  item.loading -= 1;
  if (code !== 200) {
    item.errors.push(request.kind + ": HTTP " + code);
    changed();
    return;
  }
  if (request.kind === "readme") {
    item.readme = body;
  } else {
    const data = record(decode(body));
    if (Object.keys(data).length === 0) {
      item.errors.push(request.kind + ": invalid JSON response");
    } else if (request.kind === "native") {
      item.native = data;
    } else if (request.kind === "service") {
      item.service = data;
    } else if (request.kind === "ci") {
      item.ci = data;
    } else if (request.kind === "release") {
      if (text(data.commit) !== text(record(pointers[item.name]).commit)) {
        item.errors.push("Package manifest does not match registry version.");
      } else {
        remember(database, request.url, body);
        item.release = data;
      }
    }
  }
  changed();
}

function cancelRequests() {
  for (let index = 0; index < active.length; index++) {
    cancel(active[index].id);
  }
  waiting = [];
  waitingIndex = 0;
  active = [];
}

function reload() {
  cancelRequests();
  byName = {};
  modules.value = [];
  pointers = {};
  indexReady = false;
  lower = 0;
  upper = 0;
  repoPage = 1;
  failures = 0;
  status.value = "Reading public repositories and package registry…";
  busy.value = true;
  queue(API + "/orgs/ziran/repos?limit=50&page=1", "repos");
  readIndex(1);
}

export function refresh() {
  clearCache = true;
  reload();
}

export function advance(): boolean {
  if (!busy.value && waitingIndex === waiting.length) {
    return false;
  }
  try {
    if (!cache.ready()) {
      const error = cache.error();
      if (error !== "") {
        throw error;
      }
      status.value = "Opening the Gitea SQLite cache…";
      return false;
    }
    if (!cacheReady) {
      status.value = "Reading public repositories and package registry…";
    }
    prepareCache(cache);
    return advanceRequests(cache);
  } catch (error) {
    cancelRequests();
    busy.value = false;
    status.value = "Could not load the Gitea catalog: " + String(error);
    return true;
  }
}

function advanceRequests(database: Database): boolean {
  let didChange = false;
  const remaining: Request[] = [];
  for (let index = 0; index < active.length; index++) {
    const request = active[index];
    const result = poll(request.id);
    if (result.state === "pending" || result.state === "started") {
      remaining.push(request);
      continue;
    }
    didChange = true;
    if (result.state === "done") {
      response(request, result.status, result.body, database);
    } else {
      failures += 1;
      const message = result.state === "error" ? result.error : "Request cancelled";
      const item = moduleNamed(request.name);
      if (item !== null) {
        item.loading -= 1;
        item.errors.push(request.kind + ": " + message);
      }
      status.value = "Request failed: " + request.url + " — " + message;
    }
  }
  active = remaining;
  while (waitingIndex < waiting.length && active.length < 4) {
    const request = waiting[waitingIndex];
    waitingIndex += 1;
    // Numbered registry generations and commit-addressed manifests are immutable.
    // Missing generations and all branch-relative data must still be read live.
    if (request.kind === "index" || request.kind === "release") {
      const rows = database.query("SELECT body FROM response WHERE url = ?", [
        request.url
      ]);
      if (rows.length > 0) {
        response(request, 200, text(rows[0].body));
        didChange = true;
        continue;
      }
    }
    const result = start({
      url: request.url,
      method: "GET",
      headers: [],
      body: "",
      timeout: 30000,
      maxBytes: 5242880
    });
    if (result.state === "started") {
      request.id = result.id;
      active.push(request);
    } else {
      response(request, 0, "");
      failures += 1;
      status.value = "Could not start request: " + request.url;
    }
  }
  busy.value = waitingIndex < waiting.length || active.length > 0;
  if (!busy.value && failures === 0) {
    status.value = "Live Gitea data · registry generation " + generation;
  }
  return didChange;
}

export function ciLabel(item: Module): string {
  if (Number(item.ci.total_count) > 0 && text(item.ci.sha) !== "") {
    return text(item.ci.state);
  }
  return "unknown";
}

export function releaseLabel(item: Module): string {
  if (!indexReady) {
    return "Latest package unknown: registry not read yet";
  }
  const commit = text(record(pointers[item.name]).commit);
  return commit === "" ? "No package in current registry index" : commit;
}

reload();
