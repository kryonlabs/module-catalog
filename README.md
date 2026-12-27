# Ziran Modules

A browser app for browsing live Ziran package versions, build status and ZX
downloads. The [Ziran website’s module inventory](https://ziran-lang.org/modules)
documents SDK coverage and links to pinned source revisions.
Built from TSX with the current Ziran web target, using the C HTTP, SQLite,
MUI, UI and Markdown modules. Follows the system theme. The module sidebar
and detail pane scroll independently.

Reads public Gitea data at runtime, without credentials or bundled catalog data:

- `https://git.waozi.xyz/api/v1/orgs/ziran/repos` (paginated), then each active
  repository's `raw/zx-package.json`. Only actual module manifests enter the catalog.
- Selected modules' `raw/README.md`, native and service descriptor paths.
- `commits/{default_branch}/status` for current CI evidence, including the exact
  commit and run links. Empty status collections mean unknown, never passing.
- The numbered `api/packages/ziran/generic/zx-index/{generation}/latest.json`
  registry, discovered by exponential and binary search, followed by immutable
  per-module version manifests. Package entries link to their actual `.zx` files.

The SQLite web provider persists validated numbered registry indexes and
commit-addressed package manifests in the origin's IndexedDB. The catalog
always reads repository pages, branch files, CI status and unpublished
registry generations from Gitea. **Refresh** clears the stored responses and
reads them again from Gitea.

Platform declarations are displayed separately from local module builds and CI.
No local build evidence is inferred from a descriptor or published package.
Request failures appear in a toast with a Refresh action; no offline/static substitute catalog is used.
Gitea must allow CORS from `https://ziran-lang.org` and localhost for development.

From the SDK root with Emscripten activated, run

    (cd ../../kryon/modules && ../../ziran/ziran/ziran install)
    ./ziran check ../../kryon/modules/app.tsx
    EMCC="$(command -v emcc)" ./ziran build ../../kryon/modules/app.tsx --target web -o ../../kryon/modules/build/index

The flat `build/` contains final web artifacts, with `index.html` as the entry.
The SDK’s `tests/benchmarks/kryon/run modules` command uses these artifacts to
benchmark catalog startup and filtering against live Gitea data.
