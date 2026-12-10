import { signal } from "ziran";
import type { Element } from "ziran";
import "ziran/mui/palette.css";
import "ziran/mui/foundation.css";
import "ziran/mui/typography.css";
import "ziran/mui/controls.css";
import "ziran/mui/surfaces.css";
import { systemTheme } from "ziran/mui/system";
import { MarkdownLineView } from "ziran/ui/markdown";
import { markdownLines } from "ziran/text/markdown";
import { equalIgnoringCase } from "ziran/text/ascii";
import {
  GITEA,
  modules,
  status,
  busy,
  revision,
  advance,
  refresh,
  select,
  record,
  text,
  ciLabel,
  releaseLabel
} from "./catalog";
import type { Module } from "./catalog";
import "./catalog.css";

const appearance = systemTheme();
const query = signal("");
const selected = signal("");

function current(): Module | null {
  revision.value;
  const all = modules.value;
  for (let index = 0; index < all.length; index++) {
    if (all[index].name === selected.value) {
      return all[index];
    }
  }
  return all.length > 0 ? all[0] : null;
}

function frame(time: number): boolean {
  const themeChanged = appearance.frame(time);
  const changed = advance();
  const item = current();
  if (item !== null && !item.detailed) {
    select(item);
  }
  return themeChanged || changed;
}

function Navigation(): Element {
  revision.value;
  const rows: Element[] = [];
  const all = modules.value;
  const active = current();
  const search = query.value;
  for (let index = 0; index < all.length; index++) {
    const item = all[index];
    const value = item.name + " " + item.description;
    let matches = search === "";
    for (let offset = 0; offset <= value.length - search.length && !matches; offset++) {
      matches = equalIgnoringCase(value.slice(offset, offset + search.length), search);
    }
    if (!matches) {
      continue;
    }
    rows.push(
      <button
        className={
          "module-link" +
          (active !== null && active.name === item.name ? " selected" : "")
        }
        aria-current={active !== null && active.name === item.name ? "true" : "false"}
        onClick={() => {
          selected.value = item.name;
          select(item);
        }}
        key={item.name}
      >
        <span>{item.name}</span>
        <small>{"CI: " + ciLabel(item)}</small>
      </button>
    );
  }
  return (
    <div className="module-list">
      {rows.length > 0 ? rows : <p>No matching modules.</p>}
    </div>
  );
}

function Dictionary(props: { data: Record<string, unknown>; kind: string }): Element {
  const names = Object.keys(props.data);
  const rows: Element[] = [];
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    const value = props.data[name];
    const detail = record(value);
    rows.push(
      <tr key={name}>
        <td>
          <code>{name}</code>
        </td>
        <td>{props.kind === "entries" ? text(detail.kind) : "dependency"}</td>
        <td>
          <code>
            {props.kind === "entries"
              ? text(detail.source)
              : typeof value === "string"
                ? value
                : text(detail.commit)}
          </code>
        </td>
      </tr>
    );
  }
  return names.length === 0 ? (
    <p>None declared.</p>
  ) : (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>{props.kind === "entries" ? "Source" : "Version / revision"}</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

function platformDeclaration(item: Module, platform: string): string {
  const hosts = record(item.manifest.hosts);
  const hasNative = text(hosts.native) !== "";
  const hasService = text(hosts.service) !== "";
  if (!hasNative && !hasService) {
    return "No host code declared";
  }
  if (hasNative && Object.keys(item.native).length === 0) {
    return "Unknown: native descriptor unread";
  }
  if (hasService && Object.keys(item.service).length === 0) {
    return "Unknown: service descriptor unread";
  }
  const key =
    platform === "Linux" ? "native" : platform === "Android" ? "android" : "web";
  const nativeDeclared =
    !hasNative || Array.isArray(item.native.sources) || item.native[key] !== undefined;
  const serviceDeclared = !hasService || item.service[key] !== undefined;
  return nativeDeclared && serviceDeclared
    ? "Declared in host descriptors"
    : "No complete provider declaration";
}

function Platforms(props: { item: Module }): Element {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Platform</th>
            <th>Source declaration</th>
            <th>Local module build</th>
          </tr>
        </thead>
        <tbody>
          {["Linux", "Android", "Web"].map((name) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{platformDeclaration(props.item, name)}</td>
              <td>Unknown — no local evidence attached</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ContinuousReadme(props: { value: string }): Element {
  const lines = markdownLines(props.value);
  const groups: Element[] = [];
  let views: Element[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    views.push(
      <div key={"line-" + index}>
        <MarkdownLineView line={line} />
      </div>
    );
    if (views.length === 60 || index === lines.length - 1) {
      const children = views;
      groups.push(<div key={"group-" + index}>{children}</div>);
      views = [];
    }
  }
  return <div className="readme">{groups}</div>;
}

function CI(props: { item: Module }): Element {
  const item = props.item;
  const statuses = item.ci.statuses;
  const rows: Element[] = [];
  if (Array.isArray(statuses)) {
    for (let index = 0; index < statuses.length; index++) {
      const check = record(statuses[index]);
      const target = text(check.target_url);
      const url = target.slice(0, 1) === "/" ? GITEA + target : target;
      rows.push(
        <li key={index}>
          {text(check.context) +
            ": " +
            text(check.status) +
            " · " +
            text(check.description)}
          {url.slice(0, GITEA.length + 1) === GITEA + "/" ? (
            <a href={url}>Open run</a>
          ) : (
            ""
          )}
        </li>
      );
    }
  }
  return (
    <section>
      <h3>Continuous integration</h3>
      <p className="ci-state">
        {"Latest default-branch commit status: " + ciLabel(item)}
      </p>
      {text(item.ci.sha) !== "" ? (
        <p>
          Commit{" "}
          <a href={item.url + "/commit/" + text(item.ci.sha)}>
            <code>{text(item.ci.sha)}</code>
          </a>
        </p>
      ) : (
        <p>Commit status has not been read.</p>
      )}
      {rows.length > 0 ? (
        <ul>{rows}</ul>
      ) : (
        <p>No CI checks were returned. Platform verification is unknown.</p>
      )}
      <p className="muted">
        CI reports apply to the linked revision and jobs only. Source declarations and
        package availability do not prove a successful platform build.
      </p>
    </section>
  );
}

function Release(props: { item: Module }): Element {
  const item = props.item;
  const commit = text(item.release.commit);
  const entries = record(item.release.entries);
  const names = Object.keys(entries);
  const links: Element[] = [];
  for (let index = 0; index < names.length; index++) {
    const file = text(record(entries[names[index]]).file);
    if (file.slice(-3) === ".zx") {
      links.push(
        <li key={file}>
          <a
            href={
              GITEA +
              "/api/packages/ziran/generic/" +
              item.name +
              "/" +
              commit +
              "/" +
              file
            }
          >
            {file}
          </a>
        </li>
      );
    }
  }
  return (
    <section>
      <h3>Latest package</h3>
      <p className="version">
        <code>{releaseLabel(item)}</code>
      </p>
      {commit !== "" ? (
        <div>
          <a
            href={
              GITEA +
              "/api/packages/ziran/generic/" +
              item.name +
              "/" +
              commit +
              "/manifest.json"
            }
          >
            Published manifest
          </a>
          <ul>{links}</ul>
          <p className="muted">
            {"Package compiler revision: " +
              text(record(item.release.toolchain).commit)}
          </p>
        </div>
      ) : (
        ""
      )}
    </section>
  );
}

function Detail(): Element {
  const item = current();
  if (item === null) {
    return (
      <div className="empty">
        <h2>Explore Ziran modules</h2>
        <p>
          Reading the public Gitea organization. Network and API failures appear above.
        </p>
      </div>
    );
  }
  return (
    <article key={item.name}>
      <p className="eyebrow">ZIRAN / MODULES</p>
      <h2>{item.name}</h2>
      <p className="description">{item.description}</p>
      <a href={item.url}>View repository ↗</a>
      {item.loading > 0 ? <p className="muted">Loading module evidence…</p> : ""}
      {item.errors.length > 0 ? (
        <div className="errors" role="alert">
          {item.errors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      ) : (
        ""
      )}
      <section>
        <h3>Platform support</h3>
        <Platforms item={item} />
      </section>
      <CI item={item} />
      <Release item={item} />
      <section>
        <h3>Entries</h3>
        <Dictionary data={record(item.manifest.entries)} kind="entries" />
      </section>
      <section>
        <h3>Dependencies</h3>
        <Dictionary data={record(item.manifest.dependencies)} kind="dependencies" />
      </section>
      <section>
        <h3>Native and service descriptors</h3>
        {text(record(item.manifest.hosts).native) !== "" ? (
          <div>
            <h4>{text(record(item.manifest.hosts).native)}</h4>
            <pre>{JSON.stringify(item.native)}</pre>
          </div>
        ) : (
          <p>No native descriptor declared.</p>
        )}
        {text(record(item.manifest.hosts).service) !== "" ? (
          <div>
            <h4>{text(record(item.manifest.hosts).service)}</h4>
            <pre>{JSON.stringify(item.service)}</pre>
          </div>
        ) : (
          <p>No service descriptor declared.</p>
        )}
      </section>
      <section>
        <h3>README</h3>
        {item.readme !== "" ? (
          <ContinuousReadme value={item.readme} />
        ) : (
          <p>README not loaded.</p>
        )}
      </section>
    </article>
  );
}

function App(): Element {
  return (
    <main
      className={appearance.className() + " catalog"}
      style={appearance.style()}
      onFrame={frame}
    >
      <header>
        <a className="brand" href="/">
          Ziran
        </a>
        <h1>Modules</h1>
        <span className="count">{modules.value.length}</span>
        <button className="mui-button" onClick={refresh} disabled={busy.value}>
          Refresh
        </button>
      </header>
      <div className="notice" role="status">
        {status.value}
      </div>
      <div className="columns">
        <aside>
          <label htmlFor="search">Find a module</label>
          <input
            id="search"
            type="search"
            placeholder="Name or description"
            value={query.value}
            onInput={(value) => {
              query.value = value;
            }}
          />
          <nav aria-label="Modules">{Navigation()}</nav>
          <a className="org-link" href={GITEA + "/ziran"}>
            All Gitea repositories ↗
          </a>
        </aside>
        <div className="content" key={selected.value}>
          {Detail()}
        </div>
      </div>
    </main>
  );
}

export default (
  <window title="Ziran Modules" w={1200} h={800}>
    <App />
  </window>
);
