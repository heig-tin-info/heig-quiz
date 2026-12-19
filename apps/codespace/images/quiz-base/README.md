# images/quiz-base — the workspace image

`quiz-base` is the image of the online workspace (ADR-146): code-server and
the platform's **contract** (no port proxy, no extension gallery, the
status-bar extension, the Safe Exam Browser workarounds, the entrypoint,
user 1000, a read-only root that nothing outside the work volume can write,
no notebook support), and the C and C++ toolchain of today's labs: `gcc`,
`g++`, a `gdb` that is really usable (ASLR can be disabled), `make`, `git`,
`clangd`, `python3`, `pytest`, the man pages and Baygon 0.7, and the
terminal's editors, `nano` and `vim` (§ Editors and git's configuration).

The repository's CI publishes it, public, as
`ghcr.io/heig-tin-info/quiz-base:<VERSION>` (§ Releasing); the portal runs a
release by digest, pinned in [deploy/quiz-base.ref](../../deploy/quiz-base.ref).
A course image derives from it (`FROM ghcr.io/heig-tin-info/quiz-base:<version>`)
and keeps the contract; the platform builds no image on the engine VM.

Framework: [ADR-146](../../../../docs/adr/ADR-146-images-publiques-de-l-espace-de-travail.md),
[docs/history/milestone-0.md](../../docs/history/milestone-0.md) § P1,
[docs/history/analyse.md](../../docs/history/analyse.md) § 3.2, 3.4, 3.5 and 4.3,
invariants 1 and 3 of [CLAUDE.md](../../CLAUDE.md).

## Files

| File | Role |
| --- | --- |
| `Containerfile` | the image |
| `VERSION` | the release this tree is, `x.y.z` (§ Releasing) |
| `CONTRACT` | the version of the contract `contract/check` holds images to |
| `contract/check` | the contract check (§ The contract), built into the image with its manifest written in |
| `entrypoint.sh` | copies the machine settings into the tmpfs `user-data-dir`, trusts the return URL's origin, then `code-server` |
| `settings.json` | machine settings, installed as `/etc/code-server/settings.json` |
| `clangd.yaml` | clangd's default flags per language, installed as `/etc/clangd/config.yaml` and `~/.config/clangd/config.yaml` (§ C++) |
| `resolv.conf` | empty resolver, installed as `/etc/resolv.conf` |
| `seb-workbench.js` | Safe Exam Browser clipboard bridge and battery button, loaded by the workbench page (§ Safe Exam Browser in the workbench) |
| `extension/` | source of `heig.codespace-statusbar`, packaged into a `.vsix` at build time |
| `baygon/baygon.in`, `baygon/requirements.txt` | Baygon's one requirement, and everything it installs, pinned by hash (§ Baygon) |
| `run-hardened.sh` | `podman run` with the mandatory hardening |
| `test.sh`, `test-hardening.sh`, `test-toolchain.sh`, `test-lib.sh` | the acceptance tests (§ Testing) and what they share |
| `test-derived.sh` | the contract check against derived images (§ Testing; CI only) |
| `test-debug-io.js` | `test-toolchain.sh` § 4: a debug session through webfreak.debug's real adapter, with the program's terminal |
| `../build.sh` | the build, with the release labels from `VERSION` and `CONTRACT` |
| `../ci-test.sh` | the CI's engine set-up, cold build and four tests, for both jobs of `.github/workflows/quiz-base.yml` |
| `../release-check.sh`, `../publish.sh` | the candidate's guard and its publication, by the same workflow |
| `../../infra/seccomp/codespace.json` | seccomp profile of the project: the runner's plus `ptrace` (M6-05) |
| `../../infra/apparmor/codespace` | AppArmor profile of the project (what makes gdb work again) |

## Pinned versions

| Item | Version | Pinning |
| --- | --- | --- |
| Base | Debian 13.6 "trixie" slim | digest `sha256:abc9cb88a5587630d7f915f47b23b0668fe250fbfc6457aa4d52b534c1bbf73f` |
| code-server | **4.137.0** (VS Code 1.137.0, commit `b11dabda`) | `ARG CS_VERSION`, `.deb` from the GitHub release `coder/code-server` |
| gcc | 14.2.0 (Debian 14.2.0-19) | Debian stable repository |
| g++ | 14.2.0 (Debian 14.2.0-19), with `libstdc++-14-dev` | Debian stable repository (package `g++`, Debian's default, the same GCC as `gcc`) |
| gdb | 16.3 (Debian 16.3-1) | Debian stable repository |
| clangd | 19.1.7 | package `clangd` |
| git | 2.47.3 | Debian stable repository |
| nano | 8.4 (Debian 8.4-1+deb13u1) | Debian stable repository |
| vim | 9.1.1230 (Debian 2:9.1.1230-2+deb13u2), with `vim-runtime` | Debian stable repository (package `vim`, not `vim-tiny`: § Editors and git's configuration) |
| `llvm-vs-code-extensions.vscode-clangd` | 0.6.0 | Open VSX, resolved at build time |
| `webfreak.debug` | 0.27.0 | Open VSX, resolved at build time |
| `heig.codespace-statusbar` | 0.4.2 | local source `extension/`, packaged at build time |
| Python | 3.13.5 (package `python3`) | Debian stable repository; the interpreter of Baygon and pytest |
| Baygon | **0.7.0** (MIT, HEIG-VD) | `baygon/requirements.txt`: it and its 18 dependencies pinned by version and sha256, wheels only |
| pytest | 8.3.5 (Debian 8.3.5-2), with pluggy 1.5.0, iniconfig 1.1.1, packaging 25.0 | Debian stable repository (package `python3-pytest`, § pytest) |
| `@vscode/vsce` (packaging only) | 4.0.0 | `ARG VSCE_VERSION`, `npx` in the `vsix` stage |
| Node of the packaging stage | `node:22-slim` | digest `sha256:4d676821dff059fd00d277ee4261ef34ea712317fed0737c03941481b5760c96` |

The two Open VSX extensions are pinned by identifier only: Open VSX does not
guarantee that an old version stays available. The version actually
selected at build time is written into `/etc/code-server/extensions.lock` **inside
the image**, and the build fails if either of the two is missing. No `.vsix` had to
be downloaded by hand: `code-server --install-extension <id>` from Open
VSX (code-server's default gallery) worked for both.

## Building and running

From `apps/codespace`, as in [CLAUDE.md](../../CLAUDE.md):

```bash
images/build.sh                       # localhost/quiz-base:dev

CTR_NAME=qb-demo VOL_DIR=/srv/codespace/volumes/demo images/quiz-base/run-hardened.sh
images/quiz-base/test.sh && images/quiz-base/test-hardening.sh && images/quiz-base/test-toolchain.sh

# on a host without AppArmor (the WSL2 workstation):
APPARMOR= images/quiz-base/run-hardened.sh
APPARMOR= images/quiz-base/test.sh

# iterating on uncommitted changes (test.sh § 2 is strict otherwise):
QUIZ_BASE_ALLOW_UNKNOWN_REVISION=1 images/quiz-base/test.sh
```

`build.sh` drives the rootful socket with `podman --remote --url
unix:///run/podman/podman.sock`; without `--remote` the binary silently
falls back to local rootless mode and builds into another store. It passes
`VERSION`, `CONTRACT` and the commit as `--label`s (step 8 says why), the
labels `io.quiz.base.version`, `io.quiz.base.contract` and the
`org.opencontainers.image.*` ones (the revision `<sha>-dirty` when
`quiz-base/` differs from the commit). Its default tag, like the tests' and
`run-hardened.sh`'s, is `localhost/quiz-base:dev`: only the CI's
`publish.sh` names the image `ghcr.io/heig-tin-info/quiz-base`.

`run-hardened.sh` accepts `CTR_NAME`, `VOL_DIR`, `IMAGE`, `NETWORK`,
`SECCOMP`, `APPARMOR`, `PODMAN_URL`, `EXTRA_ARGS`. It writes the container
identifier on standard output. `NETWORK` is `none` for P1; P2 will start it
with `NETWORK=codespace`. `APPARMOR` is `codespace` by default and an empty
value drops the flag entirely, for a host without AppArmor (see § AppArmor).

## Modifying the image

Every change of what the image is made of (anything here but this README,
the tests and `run-hardened.sh`) comes with a new `VERSION`: the pull
request's `quiz-base` check refuses it otherwise (§ Releasing).

- **Change clangd's default flags**: edit `clangd.yaml` (one fragment per language) and the two `clangd --check` assertions of `test-toolchain.sh` § 5.
- **Add an apt package**: add it to the `apt-get install` list of the `Containerfile` (step 1), add its binary to the presence assertion of `test-toolchain.sh` § 2 (`test -x /usr/bin/…`), and add a row to the pinned-versions table above. A package a single course needs belongs in that course's image, not here.
- **Add an extension**: one `ARG` for its identifier, one `--install-extension` in the same `RUN`, one `grep -qi "^<id>@"` against `/etc/code-server/extensions.lock` so that the build fails if it is missing, its id in `extensions.allowed` of `settings.json`, the exact expected list asserted in `test.sh` § 3 (three ids, sorted), and a row in the pinned-versions table.
- **Bump Baygon**: the version in `baygon/baygon.in`, then the `uv pip compile` command in the header of `baygon/requirements.txt` (keep the header), the version asserted by `test-toolchain.sh` § 3, and the row above. A dependency that ships no wheel for CPython 3.13 on x86_64 fails the build (`--only-binary=:all:`): no compiler is ever brought in for it.
- **Bump code-server**: `ARG CS_VERSION` in the `Containerfile` and the rows above; the release's version says it (a minor or a major `VERSION`, at least). Then re-check copy and paste in the editor, the terminal and the find widget under SEB 3.10.3's `Clipboard.js` (transcribed and injected after load, Windows user agent): `seb-workbench.js` relies on VS Code's EditContext editor, xterm's paste handler and `navigator.clipboard` (§ Safe Exam Browser in the workbench).
- **Change the contract** (a change to what `contract/check` checks, or one a course image must follow): bump `CONTRACT` too, and say in the release's pull request what a course image must change. A change to a file the manifest names that a course image need not follow (a fix of `seb-workbench.js`, say) bumps `VERSION` only: the manifest is recomputed at build time.
- **Deploy**: § Releasing, then [deploy/RUNBOOK.md](../../deploy/RUNBOOK.md) §7.

## The contract

What the portal relies on in any image it runs, quiz-base or a course
image derived from it (ADR-146 §5), is what
[contract/check](contract/check) checks, from inside a running container,
as uid 1000, once code-server answers; its comments say what each check
holds and why. In short: code-server's flags and gallery, the files the
contract owns byte for byte (the manifest), the machine settings' keys
that protect the platform (every other key, more allowed extensions
included, is the course image's), what may and may not be written, and
what code-server serves; with `--base`, no notebook support (ADR-146 §9
lets a course image bring it back).

The manifest is computed at build time, after every step that writes those
files (`Containerfile` step 7), and written **into** the check, the image's
only copy, `/usr/local/lib/quiz-base/check`. The portal runs the check of
a **released base** in a candidate's container, piped over
`podman exec -i … sh -s`, never the candidate's own copy:

```bash
podman exec -i <container> sh -s -- [--base] < check    # one line per check; the first failure exits 1
```

It catches accidents, not the image's author, who can rewrite any file of
the base; what security needs is the portal's own at run time (the
session's flags, the user, the network). Images derived from the base keep
its `User`, `Entrypoint` and `Cmd` (`test.sh` § 1 holds the base to them).

## Testing

Three tests, each starting its own containers through `run-hardened.sh`
and removing them; prerequisites (rootful Podman on
`unix:///run/podman/podman.sock`, the image built or pulled, `python3` on
the host, the `codespace` AppArmor profile or `APPARMOR=`) in `test-lib.sh`.
Each takes the image as its argument; a release passes all three, in CI
(`.github/workflows/quiz-base.yml`) and again on the engine VM before the
portal switches to it (`deploy/base-image.sh`). A fourth, `test-derived.sh`,
builds derived images, so it runs in CI and on a workstation only.

- **`test.sh`, the contract**:
  - § 1 the image's `User` (1000:1000), `Entrypoint` and empty `Cmd`, and its release labels;
  - § 2 the image's check is `contract/check` of the commit the image was built from (its revision label), its manifest that commit's hashes (an older release is held to its own sources; strict: a revision the checkout lacks, or a `-dirty` local build, fails unless `QUIZ_BASE_ALLOW_UNKNOWN_REVISION=1`, which only a workstation sets: it skips the former with a note and holds the latter to the working tree), and `check --base` passes against the image;
  - § 3 no extension can be installed, and the server knows exactly the three baked-in ones;
  - § 4 code-server: the base's own machine settings in force (the protected keys are the check's), the settings found in the embedded package, the font-prompt chain, the colour-scheme settings and their two bundled themes, the return URL's origin trusted (and nothing trusted without one), the neutralised gallery in its log, no uncaught exception;
  - § 5 name resolution fails in under two seconds;
  - § 6 the container carries the seven portal variables and nothing else (no `PYTHON*` either), the git identity works without a configuration file, and the VS Code server inherits the environment.
- **`test-hardening.sh`, the session's hardening seen from inside**:
  - § 0 the container starts under `run-hardened.sh` and answers `/healthz` (prints `MESURE_DEMARRAGE_SECONDES`);
  - § 1 `personality(ADDR_NO_RANDOMIZE)` passes the project seccomp profile, and the control container on the default profile still varies;
  - § 2 `/usr/bin` and `/opt/baygon` are read-only (the rest of the root is the check's), `CapEff` is zero, `NoNewPrivs` is 1, the seccomp filter is loaded and the AppArmor label is the `codespace` profile (skipped with a note on a host without AppArmor);
  - § 3 the host UID is outside 0–65535, and two containers side by side get different host UIDs;
  - § 4 a fork bomb is capped by `--pids-limit 256`, the host and the neighbouring container are intact;
  - § 5 the seccomp profile is the runner's plus `ptrace`: `unshare -r true` fails, and raw `unshare(CLONE_NEWUSER)` and `mount(2)` answer `ENOSYS`.
- **`test-derived.sh`, the check on derived images**: one that allows one more extension (and a language setting) passes; one that turns automatic tasks on, allows `"*"` or disallows the status-bar extension fails, naming the key.
- **`test-toolchain.sh`, what a C or C++ lab uses** (a course image may change all of it):
  - § 1 `gdb` runs a program and produces a backtrace, with no "Operation not permitted", and breaks in `main`, steps over a line and into a call;
  - § 2 the toolchain's binaries (`pytest`, `nano` and `vim` included), clangd's configuration at both paths, the man pages;
  - § 3 Baygon 0.7.0 is on `PATH`, passes a trivial test file and reports a failing one without network, holds no `pip` (nor has `/usr/bin/python3` one) and its byte-code was compiled at build time;
  - § 4 a program debugged through webfreak.debug's real adapter, launched with the configuration the status-bar extension makes, prints its prompt in its own terminal, reads the `7` typed there, stops on a breakpoint, and none of its I/O reaches the debug console;
  - § 5 C++: `g++` has the major version of `gcc`; a C++20 program on `<vector>`, `<ranges>` and `<format>` compiles with `-std=c++20 -Wall -Wextra -pedantic` and runs; gdb breaks in it and prints a `std::vector` through libstdc++'s auto-loaded pretty-printers; § 4's debug session, on a C++ program, keeps its I/O in the Program terminal; `clangd --check` parses the `.cpp` with `-std=c++20` and no error, and a `.c` still with `-std=c17`;
  - § 6 pytest: `/usr/bin/python3 -m pytest --version` succeeds and pytest's byte-code was compiled at build time; a miniature lab's `make test` (`pytest -vv --junitxml=report.xml`) runs a compiled C program through `subprocess` and checks that `tmp_path` is under `/tmp`, 2 passed; `python3 -m pytest -q --junitxml=report.xml` writes a two-test report in `/work`, and its `conftest.py`, which imports `_pytest.junitxml.xml_key`, finds the key the junitxml plugin stored and leaves a marker; both under `-W error`, and `.pytest_cache` and the rewritten test's byte-code land in `/work`;
  - § 7 git's configuration and the terminal's editor: `/etc/gitconfig` is exactly `init.defaultBranch main` and `pull.rebase false`; in a fresh repository `git var GIT_EDITOR` is nano, the first branch `main`, `EDITOR` and `VISUAL` nano; nano keeps no history file; `git.terminalGitEditor` is on in the machine settings in force and the git extension's `git-editor.sh` is there.

## Releasing

A pull request that changes the image bumps `VERSION` (semantic: a patch
for a fix, a minor for an addition, a major when a course image must
change, with `CONTRACT`); its `quiz-base` check builds cold, runs the four
tests and refuses an image change without a new `VERSION`
(`release-check.sh`). On merge, `.github/workflows/quiz-base.yml` builds and
tests again and pushes the tested image as `:<VERSION>`, a **candidate**,
never overwriting a tag. A candidate becomes a **release** only once the
approved production deploy has pinned it, tested it on the engine VM and
switched to it; only then does `latest` move and may course images derive
from it (ADR-146, amendment of 2026-11-25). The procedure, the first
release's included: [deploy/RUNBOOK.md](../../deploy/RUNBOOK.md) §7.

## Measurements (2026-09-17, WSL2, 24 cores, Podman 5.7 rootful, crun, overlay)

| Measurement | Value |
| --- | --- |
| Full `--no-cache` build | **45 – 51 s** (of which ~25 s downloading the 233 MB `.deb`) |
| Build with layer cache | 4.0 s |
| Image size | **1.50 GB** (1,499,111,868 bytes); **1.55 GB** (1,547,182,164) with Baygon, 2026-11-15 (§ Baygon); **1.61 GB** (1,607,441,416) with g++, 2026-11-15 (§ C++); 1,610,959,391 with pytest, 2026-11-16 (§ pytest) |
| `podman run` (command returns) | 0.18 s |
| `podman run` → `/healthz` 200 | **0.61 – 0.76 s** warm, **1.0 s** on the first start after a build (cold page cache). Measurement printed by `test-hardening.sh`: `MESURE_DEMARRAGE_SECONDES` |
| `podman run` → `GET /` (workbench HTML served) | 0.95 – 1.01 s |

Reading for the "pre-warmed pool" decision of
[docs/history/analyse.md § 3.4](../../docs/history/analyse.md): starting the container
is not the expensive part. One second between `podman run` and a workbench
served, on an image that is already local, leaves more than nine seconds for
authentication, volume creation, seeding of the staging repository and
loading of the browser. **Nothing in this measurement justifies
building a pre-warmed pool.** To be measured again at milestone 1 with twenty simultaneous
containers: the measurement above is single-container, and the cost of a
`--userns=auto` is in the `chown` over the layers, not in the `run`.

## code-server options: checked in `code-server --help` of 4.137.0

Every option required by milestone-0 § P1 exists in the pinned version.
Verification done by running `code-server --help` inside the built image.

| Option | Present in 4.137.0 |
| --- | --- |
| `--auth none` | yes |
| `--bind-addr 0.0.0.0:8080` | yes |
| `--disable-file-downloads` | yes |
| `--disable-file-uploads` | yes |
| `--disable-workspace-trust` | yes |
| `--disable-update-check` | yes |
| `--disable-getting-started-override` | yes |
| `--extensions-dir` | yes |
| `--user-data-dir` | yes |
| `--install-extension`, `--list-extensions`, `--force` | yes (build) |
| `--link-protection-trusted-domains` | yes (`string[]`; see § Return link trusted) |
| `--disable-proxy` | yes (audit L24: [ADR-047, amendment of 2026-10-11](../../../../docs/adr/ADR-047-espace-de-travail-en-ligne.md#amendment-2026-10-11-one-origin-for-every-session-audit-l24)) |

`EXTENSIONS_GALLERY='{"serviceUrl":"","itemUrl":"","resourceUrlTemplate":""}'`
is taken into account: the start-up log shows `Using custom extensions
gallery`, and `test.sh` makes an assertion out of it.

### No notebook support (2026-10-11, audit L24)

The image deletes code-server's bundled `ipynb` and `notebook-renderers`
extensions (`Containerfile` step 2b): a notebook's rendered output has no
place on the portal's shared origin (audit L24).
`ipynb` is the only bundled extension contributing a notebook type; without
it the notebook editor fails on an `.ipynb` and offers the text editor. Deleting at build time, rather than
`--disable-extension` in the entrypoint, leaves nothing to load or re-enable
and is redone by every rebuild; the contract check asserts it (`check --base`, § The contract). The rule set and
its planned full fix are
[ADR-047's amendment of 2026-10-11](../../../../docs/adr/ADR-047-espace-de-travail-en-ligne.md#amendment-2026-10-11-one-origin-for-every-session-audit-l24).
The rule binds quiz-base only: a course image derived from it may bring
notebook support back, a risk the product owner accepted for that course's
sessions ([ADR-146 §9](../../../../docs/adr/ADR-146-images-publiques-de-l-espace-de-travail.md)),
which is why the check is `--base` only.

## Machine settings

`/etc/code-server/settings.json` is copied by the entry point into
`/run/code-server/User/settings.json` **and** `/run/code-server/Machine/settings.json`
(the `user-data-dir` is a tmpfs, hence reset on every container start).

The seven required keys are present and their names really do exist in the
embedded VS Code 1.137.0 package (literal search in
`/usr/lib/code-server/lib/vscode/out`):

`files.autoSave: afterDelay`, `files.autoSaveDelay: 1000`,
`extensions.autoUpdate: false`, `update.mode: none`,
`telemetry.telemetryLevel: off`, `chat.disableAIFeatures: true`,
`extensions.allowed` restricted to `llvm-vs-code-extensions.vscode-clangd`,
`webfreak.debug` and `heig.codespace-statusbar` (with `"*": false`).

Added on top, not required but consistent: `extensions.autoCheckUpdates`,
`update.showReleaseNotes`, `workbench.startupEditor`,
`security.workspace.trust.enabled`, and `clangd.path: /usr/bin/clangd` +
`clangd.checkUpdates: false` — without which the clangd extension tries to
download its binary and fails, the network being cut off (docs/history/analyse.md § 3.5).
`git.terminalGitEditor: true`: git's editor in the integrated terminal is a
VS Code tab (§ Editors and git's configuration).

`task.allowAutomaticTasks: off` ([ADR-129](../../../../docs/adr/ADR-129-depot-ouvert-par-l-equipe-dans-l-espace-de-travail.md) §10):
a repository's `runOn: folderOpen` task never starts by itself. It is set
for every session, not only a staff member's review session: no template
relies on an automatic task, and a student starts a task by hand as before.
A mitigation, not a guarantee (ADR-129 §9). It takes effect with the next
image build; `test.sh` § 4 checks the name in the bundled package (listed
under [TODO(verify)](#todoverify)).

### The two settings added after the first real trial (2026-09-18)

Feedback 1 and 2 of [docs/history/leads.md](../../docs/history/leads.md), "Feedback from the first
real trial". Both names were **looked up in the embedded package**, not
recalled from memory: literal `grep` in
`/usr/lib/code-server/lib/vscode/out/vs/workbench/workbench.web.main.internal.js`
of the built image. `test.sh` § 4 replays both searches, and over the
complete declaration, so that a change of version breaks the test
rather than the behaviour.

**1. Secondary side bar hidden at start-up.**

```json
"workbench.secondarySideBar.defaultVisibility": "hidden"
```

Proof, as it comes out of the package (minified, truncated):

```js
"workbench.secondarySideBar.defaultVisibility":{type:"string",
 enum:["hidden","visibleInWorkspace","visible","maximizedInWorkspace","maximized"],
 default:"visibleInWorkspace", …}
```

The upstream default is `visibleInWorkspace`: that is indeed what opened an empty
bar, the chat view that used to live in it being disabled by
`chat.disableAIFeatures`. `hidden` is the first value of the declared
enumeration. Neighbouring keys noticed along the way, not used:
`workbench.secondarySideBar.forceMaximized` (marked `experimental`) and
`workbench.secondarySideBar.showLabels`.

**2. Keybindings independent of the detected keyboard layout.**

```json
"keyboard.dispatch": "keyCode"
```

Proof:

```js
{id:"keyboard",order:15,type:"object",title:…,properties:{
 "keyboard.dispatch":{scope:1,type:"string",enum:["code","keyCode"],
   default:"code",markdownDescription:…,included:jo===2||jo===3},
 "keyboard.mapAltGrToCtrlAlt":{…,included:jo===1}}}
```

and, in use:

```js
function Dwn(s){let o=s.getValue("keyboard"),e=o?.dispatch==="keyCode"?1:0; …}
```

VS Code Web has no French-Swiss layout; it detects "Swiss German"
and derives wrong keybindings from it. `keyCode` makes keybindings dispatch on
the raw key code, hence independently of the detected layout.

**Typing is not affected.** The characters the student types come
from the browser and from the operating system layout; VS Code receives them
as they are. `keyboard.dispatch` only touches the resolution of
keybindings. An `é`, an `à` or a `<` keep being typed just as
anywhere else on the machine.

### The setting added after the real sessions of 2026-09-18

**"Use the fonts on your computer" prompt when opening the editor.**

```json
"terminal.integrated.stickyScroll.enabled": false
```

Same method as the two previous ones: the cause was **looked up in the
embedded package**, not guessed. The chain, in four links:

1. the call that triggers the browser prompt (*Local Font
   Access* permission) is `window.queryLocalFonts()`, in
   `node_modules/@xterm/addon-ligatures/lib/addon-ligatures.js`:

   ```js
   else if("undefined"!=typeof window&&"queryLocalFonts"in window){
     const e={};try{const t=await window.queryLocalFonts(); …
   ```

2. the **terminal sticky scroll** loads that addon **unconditionally** —
   it does not consult `terminal.integrated.fontLigatures.enabled`. Found in
   the constructor of the overlay, `workbench.web.main.internal.js`:

   ```js
   this._stickyScrollOverlay.open(this._element),
   …
   this._xtermAddonLoader.importAddon("ligatures").then(c=>{ …
     this._ligaturesAddon=new c,this._stickyScrollOverlay.loadAddon(this._ligaturesAddon) …
   ```

   It is the second of the two calls to `importAddon("ligatures")` in the package;
   the other one, in `_refreshLigaturesAddon()`, is properly guarded
   (`if(e?.enabled){…}`) and is therefore not the cause.

3. the overlay only exists if the setting is true. `_shouldBeEnabled()`:

   ```js
   _shouldBeEnabled(){let e=this._ctx.instance.capabilities.get(2);
     return!!(this._configurationService.getValue("terminal.integrated.stickyScroll.enabled")
       &&e&&e.hasRichCommandDetection&&this._xterm?.raw?.element)}
   ```

4. and its upstream default is **true**:

   ```js
   "terminal.integrated.stickyScroll.enabled":{markdownDescription:d(18525,…),
     type:"boolean",default:!0}
   ```

Hence the prompt on opening, as soon as the shell integration has detected a
command, without anyone having asked for ligatures. `false` removes the
overlay, hence the import, hence the call.

**The second caller of `queryLocalFonts` does not run on the web.** It is the
list of fonts offered by the settings editor for `editor.fontFamily` and
`terminal.integrated.fontFamily`:

```js
fTn=async()=>{try{return[...await ut.queryLocalFonts()].map(t=>t.family)}
  catch(s){return console.error(`Failed to query fonts: ${s}`),[]}},
mNt=async()=>Vhe?(await fTn()).map(e=>({body:`${e}`})):[];
```

`Vhe` is the `isElectron` of the minified platform module
(`Ti=eZe,yt=tZe,Fr=ZJe,HSi=Ago,Ls=Ngo,Vhe=Ogo,Bt=FSi,…`, that is
`isWindows, isMacintosh, isLinux, isLinuxSnap, isNative, isElectron, isWeb`).
In a browser it is false and `mNt()` returns an empty list without asking
anything. No setting governs it, and none is needed.

**Also added, out of caution and not because it fixes anything:**

```json
"terminal.integrated.fontLigatures.enabled": false
```

It is already the upstream default (`default:!1`), verified; setting it explicitly
closes the first path (`_refreshLigaturesAddon`) even if that default were to change.

`test.sh` § 4 replays the five searches: the two declarations with their
upstream default, the unconditional import of the sticky scroll, the call in
the addon, and the complete list of the files of the package that mention
`queryLocalFonts` — any new family of files makes the test fail
rather than making the prompt reappear.

### Theme: the browser's colour scheme (2026-10-08)

The editor opened light under a dark Quiz: in a browser, VS Code 1.137.0
defaults to the "Light 2026" theme. `window.autoDetectColorScheme: true`
makes it follow the browser's `prefers-color-scheme`, as Quiz's default
"system" choice does, between `workbench.preferredDarkColorTheme` and
`workbench.preferredLightColorTheme`. Those two are written out as the
upstream defaults ("Dark 2026", "Light 2026") so that a version which renames
them fails `test.sh` § 4 instead of silently falling back. A theme the student
picks dies with the container: the `user-data-dir` is a tmpfs.

## Status bar extension `heig.codespace-statusbar`

Feedback 3 of [docs/history/leads.md](../../docs/history/leads.md). Publisher `heig`, name
`codespace-statusbar`, version `0.4.2` (0.2.0 adds the debugged program's
terminal, § Debugging; 0.3.0 the teacher's update, below; 0.4.0 SEB's quit
hint in place of "Close"; 0.4.1 German strings, English for a missing key;
0.4.2 Italian strings). Source in
`extension/`: plain JavaScript (`package.json`, `extension.js`, and the
two modules that need no `vscode`, `debugIo.js` and `update.js`, unit-tested
from `apps/codespace/src`), **no dependency, no bundler, no network access
beyond the portal's git channel, no telemetry**.

### What it displays

Two items on the right of the status bar:

1. **the remaining time** until the assignment deadline — "1 h 23 min left",
   refreshed every 30 s, warning colour
   (`statusBarItem.warningBackground`) under ten minutes, "Deadline passed"
   beyond it. The tooltip carries the local date and time of the container
   (`TZ=Europe/Zurich`) and the title of the assignment;
2. **"Close"** — command `codespace.close`, which opens the return URL with
   `vscode.env.openExternal`. In a Safe Exam Browser session (since 0.4.0,
   `CODESPACE_SEB=1`) the portal passes no return URL and the item is the
   hint **"Quit: Ctrl+Q"** instead, with no command; its tooltip is Quiz's own
   (`seb.quit`, `seb.quit.keys`: Ctrl+Q on Windows, ⌘Q on Mac, which may ask
   for a password) and says the files are saved automatically
   (`files.autoSave`, 1 s, `settings.json`). The owner's decision of
   2026-11-18: under SEB, "Close" opened a second tab with an edu-ID login
   (that tab has no platform session) and quit nothing. SEB asks to confirm
   before it quits; the work is already on disk. The palette's
   `codespace.close` shows the same hint.

Two more, read from `GET <origin>/push-status` on the portal's git channel
every 30 s: **"Push refused by GitHub"** (ADR-078 §6), and since 0.3.0
**"Update from your teacher"** (ADR-132 §11). After a teacher's sync the portal
holds the sync's commit on `refs/quiz/update/<branch>` of the staging
repository and names it, with the teacher's message, in that answer. While
`git merge-base --is-ancestor <sha> HEAD` says it is not in the student's
history, the item shows; its tooltip and its confirmation show the date and
the message as plain text (never a `MarkdownString`; link and icon syntax
broken by an invisible space). *Apply* fetches the ref from `origin` and
runs `git merge --no-ff --no-edit -m "Merge the teacher's update" <sha>` as
the student (the container's `GIT_*`): always a merge commit, never a
fast-forward (a pushed head equal to the sync's commit would read as the
platform's own). It applies cleanly or not at all — a conflict found first
by `git merge-tree --write-tree`, uncommitted changes the merge would
overwrite refused by git before it writes anything, a merge that still
stops aborted, the student's own merge, rebase or cherry-pick left alone — and names
the blocking files. The student then pushes as usual. Not tried in a real
container yet: the decisions are `update.js`'s, tested on real repositories
(`apps/codespace/src/workspaceUpdate.test.ts`); the VS Code glue is checked
by hand after a rebuild (open a lab after a sync: the item, its tooltip,
Apply, then a push).

French, German or Italian as soon as `vscode.env.language` starts with `fr`, `de` or
`it`, English otherwise (dates in `fr-CH`, `de-CH`, `it-CH`, `en-GB`).

### Return link trusted (2026-10-08)

VS Code's link protection asked before opening the "Close" URL.
`entrypoint.sh` passes the origin of `CODESPACE_RETURN_URL` (set by the portal from
`PLATFORM_URL` or `PUBLIC_URL`) to code-server's `--link-protection-trusted-domains`, which
adds it to the product's trusted domains; no new container variable.
`test.sh` § 4 finds it in the served workbench page.

### What it reads

Four of the eight environment variables of `CONTAINER_ENV_KEYS` that the
portal may set at `podman run` time (`src/sessions/launch.ts`, then
`src/engine/index.ts`); a session gets seven at most, `CODESPACE_SEB` and
`CODESPACE_RETURN_URL` never together:

| Variable | Contents | Absent |
| --- | --- | --- |
| `CODESPACE_DEADLINE` | ISO 8601 deadline (`deadlineAt` from classroom, column `assignments.closes_at`) | no countdown |
| `CODESPACE_RETURN_URL` | `${PLATFORM_URL}/` for a session born from a launch token, `${PUBLIC_URL}/` otherwise; never in a SEB session | no "Close" button |
| `CODESPACE_SEB` | `1` when the session is SEB-verified (`sessions.seb_verified`, kept once a SEB launch opened the session or relaunched its container; a container still running when a SEB launch resumes it keeps its old environment, "Close" included, until its next relaunch) | the "Close" button, if a return URL was passed |
| `CODESPACE_ASSIGNMENT_NAME` | title of the assignment | tooltip without the title |

**No secret goes in there** (invariant 1). A unit test
(`src/sessions/containerEnv.test.ts`) asserts that the portal never sets a
key outside `CONTAINER_ENV_KEYS`, and `test.sh` § 6 compares the environment of a
container started by the portal with that of a bare container: exactly seven
lines of difference, all of them in `CODESPACE_` or `GIT_` (container A is a
session outside SEB; a SEB session swaps `CODESPACE_RETURN_URL` for
`CODESPACE_SEB`, seven still).

## Git identity of the student

Feedback from the real sessions of 2026-09-18: a student could not commit
from VS Code, their container having no git identity (`git config
user.name` empty), whereas the portal knows their name and their academic
address (table `users`, fed by the classroom launch token).

The portal therefore sets four more variables at `podman run` time:

| Variable | Source |
| --- | --- |
| `GIT_AUTHOR_NAME`, `GIT_COMMITTER_NAME` | `users.display_name`, failing that `users.login` |
| `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_EMAIL` | `users.email` |

**All or nothing**: without a usable address, none of the four is set —
half an identity would make git fall back on its automatic detection
(`student@<container name>`), which is worse than a clean absence. These are
not secrets: the student already reads both of them in classroom.

### Why the variables are enough, and what is written on top

Git honours `GIT_AUTHOR_*` / `GIT_COMMITTER_*` **without any configuration
file**: `test.sh` § 6 makes a real `git commit` inside the container and
checks that `%an|%ae|%cn|%ce` carries the four values, with a
`git config --local --get user.name` that stayed empty.

The VS Code git extension is satisfied with them too. Found in
`extensions/git/dist/main.js` of the image: it only reads `user.name` /
`user.email` **in the error branch**, to qualify a `git commit`
that has already failed —

```js
try{await this.exec(["config","--get-all","user.name"])}
catch(t){throw t.gitErrorCode=X.NoUserNameConfigured,t}
```

— and it launches git with `process.env` as its base, without filtering it:

```js
t.env=Sm({},process.env,this.env,t.env||{},
  {VSCODE_GIT_COMMAND:e[0],LANGUAGE:"en",LC_ALL:"en_US.UTF-8",LANG:"en_US.UTF-8",GIT_PAGER:"cat"});
```

The portal writes `user.name` / `user.email` into
`work/.git/config` **on top of that**, because a student who types `git config user.name` must
read something. It is done from the host as long as `work/` belongs to it
(before the first `:U`), and through `engine.exec` afterwards — same constraint, and
same mechanism, as the completion of the workspace. An identity already
set by the student is **never** overwritten.

### How it receives that environment

The code-server extension host is a Node process **of the server**, not of the
browser: the extension declares `"extensionKind": ["workspace"]` in order to run there,
and reads `process.env` there. The inheritance happens in two steps, both
verified by `test.sh` § 6:

1. `code-server` (pid 1, which carries the `-e` of the `podman run`) spawns the
   VS Code server (`out/node/entry`); the test reads
   `/proc/<pid of the server>/environ` and finds the three variables there;
2. that server forks the extension host, building its environment
   from its own. Found literally in `server-main.js` of the image:

   ```js
   …catch(g){o.error("ExtensionHostConnection#buildUserEnvironment resolving shell environment failed",g)}
   let c={...process.env, …, VSCODE_ESM_ENTRYPOINT:"vs/workbench/api/node/extensionHostProcess", …}
   ```

### Packaging and installation

The `.vsix` is built in a **multi-stage step** of the `Containerfile`
(`FROM node:22-slim AS vsix`, `npx @vscode/vsce@4.0.0 package
--allow-missing-repository`); only the `.vsix` goes into the final image, not
Node nor `vsce`. `--allow-missing-repository` is necessary: the extension is
not published and has no repository of its own.

It is then installed by `code-server --install-extension` **like the
two others**, into the same read-only directory. It therefore appears
in `code-server --list-extensions` and in `/etc/code-server/extensions.lock`
(the build fails if it is missing from it), and it is added to
`extensions.allowed` of the machine settings.

The hardening is intact: `test.sh` § 3 keeps checking that no
`.vsix` brought by the student installs, and that the extensions directory
— including that of the status bar extension — is not writable.

### Limits

- **`openExternal` opens a new tab.** In lab mode, the
  "Close" button closes nothing (under SEB it is replaced by the quit hint,
  above): it opens classroom (or the portal) in one more
  tab and leaves the editor behind. That is the behaviour of
  `vscode.env.openExternal` in VS Code Web, which has no way of closing
  the current tab. A real exit would require a portal page
  ("finish the session"); that is lead 2 of docs/history/leads.md, out of
  scope here.
- **The countdown is indicative.** It does not close the session, does not block
  anything, and the time is that of the container. The portal does not use it: the
  opening window of an assignment stays decided on the server side
  (`sessions/store.ts`, `isOpen`).
- **The title of the command in the palette stays in French.** The strings
  displayed by the extension (status bar, tooltips, error message) are
  chosen at run time from `vscode.env.language`; the title declared by the
  manifest, on the other hand, is static. Localising it would require `package.nls.json` +
  `package.nls.fr.json`, a correct mechanism but one that cannot be verified without a browser;
  ruled out for a title the student does not need to read, the button being
  in the status bar.
- **An activation witness** is dropped into `/tmp/codespace-statusbar.json`
  (tmpfs) on activation, with the three variables as they were
  read. It is only there for diagnosis; it contains no secret and disappears
  with the container.

## Editors and git's configuration (2026-12-19, #1316)

Until 1.1.0 the image had no terminal editor, and Debian's git falls back on
the `editor` command: `git commit` without `-m`, a merge message and
`git rebase -i` failed. In the integrated terminal git now opens the message
in a VS Code tab and waits until it is saved and closed (`git.terminalGitEditor`
in the machine settings sets `GIT_EDITOR`; checked in a browser 2026-12-19,
code-server 4.137.0). Everywhere else the editor is nano, through `EDITOR`
and `VISUAL` (beside `PAGER`), not `core.editor`: a student's
`export EDITOR=vim` or `git config core.editor vim` wins outside the
integrated terminal, `export GIT_EDITOR=vim` inside it. `git config --global`
fails, the home directory being read-only. nano's `historylog` is unset in
`/etc/nanorc` for the same reason; vim leaves without a message.

`/etc/gitconfig` holds `init.defaultBranch main` and `pull.rebase false`:
since git 2.33.1 a pull on divergent branches with neither `pull.rebase` nor
`pull.ff` set is fatal, and ADR-132 pushes the platform's commits into the
students' repositories, so their branches diverge. No identity: the portal
passes it in the environment (§ Git identity of the student).

vim, not vim-tiny: vim-tiny only answers to `vi`, in `compatible` mode, where
the arrow keys type letters in insert mode. vim costs about 45 MB installed
(38 MB of `vim-runtime`), nano 3 MB, about 3 % of the image.

## Baygon (2026-11-15, #1102)

[Baygon](https://github.com/heig-tin-info/baygon) is the functional-test
runner of the school's C labs: their `make test` runs `baygon -v -t t.yaml`.
The image installs it at build time, in a stage of its own (`baygon` in the
`Containerfile`):

- a venv `/opt/baygon` on the same pinned Debian base, filled by
  `pip install --require-hashes --only-binary=:all: --no-deps --no-cache-dir`
  from `baygon/requirements.txt`: Baygon 0.7.0 and its 18 dependencies
  (click, typer, rich, pygments, markdown-it-py, mdurl, pydantic,
  pydantic-core, annotated-types, annotated-doc, typing-extensions,
  typing-inspection, pyyaml, eval-type-backport, termynal, markdown,
  shellingham, tinykernel), each pinned by version and sha256, wheels only,
  so nothing is compiled and nothing is resolved at build time;
- `pip` is then removed from the venv, and only the venv crosses into the
  final image: no `pip`, no `python3-venv`, no wheel cache;
- the final image installs `python3` (its interpreter, `/usr/bin/python3`,
  3.13; `libpython3.13` was already there for gdb) and links
  `/usr/local/bin/baygon`. Everything is root's and on the read-only root;
  the byte-code was compiled by `pip` at install time, so Python never needs
  to write it.

Licences: Baygon MIT (HEIG-VD); its dependencies MIT, BSD-2/3-Clause, ISC
(shellingham), Apache-2.0 (tinykernel) and PSF-2.0 (typing-extensions). None
of them asks for anything at run time, and the container has no network.

**Cost: +48.0 MB** (1,499,154,788 → 1,547,182,164 bytes, +3.2 %, both built
`--no-cache` from the same base on 2026-11-15): the venv is 31 MB (11 MB of
it byte-code, 9.6 MB Pygments, which `rich` requires), the interpreter
packages about 7 MB, and the standard library's byte-code that `python3`'s
installation compiles the rest.

A side effect: students now have `python3` in the terminal (the standard
library, and pytest since 2026-11-16; no `pip`). Baygon 0.7.0 exits 0 even when a test fails; its
summary (`1 failed, 0 passed`) is what tells, which `test-toolchain.sh` § 3 asserts.

## pytest (2026-11-16)

Some C labs test with pytest: their `make test` runs
`pytest -vv --junitxml=report.xml`, and their `make points` runs
`python3 -m pytest`, falling back on `python3 -m pip install pytest`. In a
class on 2026-11-16 the first failed with `pytest: No such file or directory`
and the second with `No module named pip`. Their tests import `pytest`,
`_pytest.junitxml.xml_key` and the standard library only.

The image installs Debian's `python3-pytest` in step 1, beside `python3`:
`/usr/bin/pytest`, and the module for `/usr/bin/python3`, so both forms work
and `make points` never reaches its `pip install`. It comes from the Debian
mirror like every other package of step 1, its byte-code compiled by the
package's postinst. Baygon has a hashed venv (§ Baygon) only because Debian
does not package it; pytest is packaged, so it takes the ordinary apt path
and is pinned like every other package of step 1, by the Debian stable
release only: the base's digest pins the base layer, not the apt index, so a
rebuild after a Debian point release may bring another pytest or pluggy. It pulls `python3-pluggy`,
`python3-iniconfig` and `python3-packaging`; `--no-install-recommends` leaves
out `python3-pygments`. Still no `pip`.

At run time pytest writes `.pytest_cache`, the assertion-rewritten byte-code
of the test files (`tests/__pycache__`) and the `--junitxml` report beside
the project, in `/work`; its `tmp_path` fixtures go under `/tmp`, a tmpfs.
`test-toolchain.sh` § 6 runs it under `-W error`, so a cache it could not write (a
`PytestCacheWarning`) would fail, checks that the cache and the byte-code
are in `/work`, and has a test of its own on `tmp_path`.

**Cost: +3.5 MB** (1,607,441,416 → 1,610,959,391 bytes, +0.2 %, 2026-11-16,
from the layer cache of the same base).

## Debugging: the program's terminal (2026-11-15, #1103)

### The defect

Under webfreak.debug 0.27.0, a program being debugged printed nothing until
it ended and could not be given input: `printf("enter a=\n"); scanf("%d",
&a);` showed no prompt, and `a` held a number nobody typed. Read in the
extension's source (`out/src/backend/mi2/mi2.js`, `load`): it spawns gdb
`--interpreter=mi2` with stdin and stdout on **pipes**, and the program gdb
runs inherits them. So:

- the program's stdout is a pipe, hence block-buffered by the C library: its
  output reaches gdb's stream, then the debug console, only when the buffer
  fills or the program ends;
- the program's stdin **is gdb's command stream**: a `scanf("%d")` reads the
  numeric token of the next MI command the extension sends (the `a = 7` of
  the issue's screenshot; `a=6` reproduced here), and the student's keys go
  to the debug console, which evaluates them as gdb expressions.

The extension's own way out, the `terminal` attribute, runs an
`x-terminal-emulator` (`out/src/backend/linux/console.js`); none exists in a
browser, and the launch waits five seconds for it and fails. Reproduced with
the image of `origin/main` in headless Chromium.

### What the image does

`heig.codespace-statusbar` registers a debug configuration provider for the
`gdb` type (`extension/debugIo.js`, `extension.js`). For every gdb `launch`
(not `attach`, not `ssh`, not a configuration whose `autorun` already sets
`inferior-tty` or `tty`):

1. it opens one integrated terminal, **Program**, reused by every later
   launch while it lives (one creation at a time: launches that arrive
   together, a compound configuration, share it). Its process, run by
   code-server's pty host like any terminal, gives the tty up as its
   controlling terminal (`TIOCNOTTY`), writes the tty's name to a file of
   `/tmp`, then waits without ever reading;
2. it prepends `set inferior-tty /dev/pts/N` to the configuration's
   `autorun`, which the extension sends before the program starts, and drops
   any `terminal` attribute;
3. once the session has started, it shows that terminal and gives it the
   focus (the debug console otherwise opens over it).

gdb then runs the program on that terminal, as its controlling terminal:
the prompt appears at once (a terminal is line-buffered), the student types
there, as in a shell (Ctrl+D and Ctrl+C were not tried).
The debug console keeps gdb's own messages. The student's own `launch.json`
needs no change, as long as its `type` is `gdb`.

Verified:

- `test-toolchain.sh` § 4, at every image test: the real adapter of webfreak.debug
  (`out/src/gdb.js`) over the Debug Adapter Protocol, the terminal spawned
  by node-pty (the module code-server's pty host uses) with the extension's
  own command line, the configuration made by `debugIo.js`: prompt in the
  terminal, `7` read, breakpoint hit, no program I/O in the debug console,
  no "Failed to set controlling terminal";
- by hand on 2026-11-15, in headless Chromium against the image: F5 on a
  `launch.json` like the one below, with and without `preLaunchTask`, opens
  **Program** focused, the `7` typed reaches the program, and a second F5
  reuses the terminal.

Not verified: a real browser on Windows, Safe Exam Browser, Ctrl+C and
Ctrl+D in the terminal.

Known limits:

- **The terminal is always "Program".** The extension has French, German and Italian strings,
  but code-server shows its interface, and gives extensions
  `vscode.env.language`, in English: the image ships no language pack (the
  comment above `pickStrings` in `extension/extension.js` says how one
  could be added without touching the extension).
- **`Invalid debug adapter` in the browser's console** once per session
  that ends normally. Not ours, and not shown to the student: VS Code
  (`getDebugAdapter`, `$acceptDAMessage` of the workbench) reports a
  message for an adapter it has already disposed. That message is
  webfreak.debug's second `terminated` event: it sends one when the program
  exits (`exited-normally`), then, after answering VS Code's `disconnect`,
  another when gdb quits (`mibase.js`, `quitEvent` on `quit`). Observed with
  the DAP driver of `test-debug-io.js`, with and without `set inferior-tty`
  alike; a matter of timing whether the second arrives after the disposal
  (it was not logged once in a run on the image without this change).

### What a lab template should hold

The same for a C lab and a C++ lab: the image's debugging is not
language-specific (the program's terminal applies to every `gdb` launch,
`test-toolchain.sh` § 4 and § 5 run it on a C and on a C++ program).

webfreak.debug is the only debugger in the image. A `launch.json` written
for Microsoft's C/C++ extension (`"type": "cppdbg"`, and a `tasks.json` of
`"type": "cppbuild"`) does not work here: that extension is not in the image
and cannot be installed (its debug type and task type are unknown, as the
student's *Output* panel said). A teacher's template should hold, in
`.vscode/`:

```json
// launch.json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Debug",
      "type": "gdb",
      "request": "launch",
      "target": "./main",
      "cwd": "${workspaceFolder}",
      "valuesFormatting": "parseText",
      "preLaunchTask": "make"
    }
  ]
}
```

```json
// tasks.json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "make",
      "type": "shell",
      "command": "make",
      "group": { "kind": "build", "isDefault": true },
      "problemMatcher": []
    }
  ]
}
```

`target` is the lab's executable; the `Makefile` must build it with `-g`
(`gcc` for C, `g++` for C++).
No `terminal`, no `autorun` setting `inferior-tty`: the image provides the
program's terminal. `problemMatcher` stays empty: `$gcc` comes from
Microsoft's extension too; clangd reports the errors in the editor.

## C++ (2026-11-15)

The school's labs are in C and in C++; the image first shipped `gcc` only,
and a C++ lab's `make` failed with `g++: No such file or directory`.

- **Compiler.** `g++`, Debian trixie's default (`g++-14` 14.2.0-19, the same
  GCC as `gcc`), with `--no-install-recommends`; it brings
  `libstdc++-14-dev`. C++20 is the standard the labs use: `<vector>`,
  `<ranges>` and `<format>` compile with GCC 14 (`std::format` since GCC 13;
  `std::print` is C++23 and not asserted). **Cost: +60.3 MB**
  (1,547,184,215 → 1,607,441,416 bytes, +3.9 %, both built `--no-cache` on
  2026-11-15).
- **gdb.** `libstdc++6`, already in the image, ships the standard library's
  pretty-printers in `/usr/share/gdb/auto-load/`; gdb's Python loads them
  from the read-only root with no setting: `print v` on a `std::vector<int>`
  shows `std::vector of length 3, capacity 3 = {2, 4, 6}` (`test-toolchain.sh` § 5).
  Debugging needs nothing else: § Debugging's `launch.json` works as it is.
- **clangd.** `clangd.yaml`, one source file installed at the paths clangd
  reads (`/etc/clangd/config.yaml`, copied to `~/.config/clangd/` at build
  time and into the tmpfs `XDG_CONFIG_HOME` by the entrypoint), gives each
  language its flags through `If: PathMatch:` fragments: `.c` gets
  `-std=c17 -Wall -Wextra`; `.cpp`, `.cc`, `.cxx`, `.C`, `.c++` and the C++
  header extensions (`.hpp`, `.hh`, `.hxx`, `.h++`, `.ipp`, `.tpp`) get
  `-std=c++20 -Wall -Wextra`. Before, `-std=c17` went to every file, and
  clangd refused it on a `.cpp` (`invalid argument '-std=c17' not allowed
  with 'C++'`, six errors on a two-line program) — and on every `.h` opened
  without its `.c` (clangd's fallback for a header is Objective-C++).
  A `.h` now matches no fragment: it gets clangd's own default, which parses
  without error but in C++ mode when no source file including it is open.

Limit: clangd applies the user configuration **after** the project's, and
`Add` appends to the command, so the image's `-std` also follows a
project's `compile_commands.json` or `.clangd` and wins over theirs
(measured: a database's `-std=c++17` and a `.clangd`'s `Add: [-std=c++17]`
both end before `-std=c++20`). Every other flag of the project is kept. The
same held for `-std=c17` before this change. A lab on another standard is
not served by the image's default; clangd 19 has no condition on "no
compilation database", and `clangd.fallbackFlags` cannot tell C from C++.

## Safe Exam Browser in the workbench (2026-11-18, #1149, #1151)

SEB Windows' isolated clipboard left VS Code's editor and terminal unable to
paste, and its hidden taskbar hides a laptop's battery. `seb-workbench.js`
bridges the clipboard and shows the battery; what SEB does, what breaks, what
the script does and what it gates on: its header comment. Here, only what
the image does to load it.

- **Injection.** code-server 4.137 has no option to add a script to the
  page. Step 2c of the `Containerfile` copies the file beside `workbench.js`
  (`lib/vscode/out/vs/code/browser/workbench/`, served by the same static
  route) and adds a classic `<script src>` before `</head>` of
  `workbench.html`, which VS Code's server reads from disk on every request
  (substituting `{{WORKBENCH_WEB_BASE_URL}}`).
- **CSP.** The page's policy is a header from VS Code's server (code-server
  adds none): `script-src 'self' 'unsafe-eval' … blob: 'nonce-…'`. A
  same-origin `src` passes.
- **`?v=`.** The static route caches for a year under a URL that only
  changes with code-server's version, so the tag carries the file's hash
  (the route reads the path only).
- **Checked** by the contract check and `test.sh` (the tag, the CSP, the file served as
  JavaScript); the script by `src/seb/sebWorkbench.test.ts`.
- **Release.** A student only gets a change once it is released and the
  release pinned (§ Releasing, [deploy/RUNBOOK.md](../../deploy/RUNBOOK.md)
  §7); a running session keeps its image until it restarts.

Limits:

- Only plain text crosses SEB's clipboard (`text/plain`), as with SEB's own
  script.
- The battery button is shown last among the status bar's left items
  (`order:1`), in the bar's flow (since 1.0.1; it floated over the middle of the bar before, and
  covered the right items of a laptop's narrower window). The left side does
  not wrap, so it stays visible; on a narrow window the right side, which
  wraps, hides its leftmost items sooner by the button's width, as for any
  left item. Its estimate reads "battery life 1 h 55 min", never "… left",
  the deadline countdown's wording.
- Text in French, German or Italian only once the image ships a language pack (as for the
  status bar extension).

## Resolver: `/etc/resolv.conf` shipped by the image

A finding that came from P2: with `--dns=none` Podman writes no `/etc/resolv.conf`,
and libc then falls back on `127.0.0.1` with **five seconds of waiting per
attempt**. Any failed resolution — `curl`, `git`, a download attempted by
clangd — makes the student wait five seconds instead of failing right
away.

The image therefore ships a static `/etc/resolv.conf` **without any `nameserver`**,
with `options timeout:1 attempts:1`. Since the root filesystem is read-only, this
file comes from the image and the student cannot replace it: that is the point.

A detail that matters: the file is placed by `COPY`, **not** by `RUN`. During
a `RUN`, buildah mounts its own `/etc/resolv.conf` over it; a
`printf > /etc/resolv.conf` inside a `RUN` writes into the mount and disappears
with it. The first attempt was made that way, the image shipped without the file, the error
detected by comparing the contents at run time.

Measured on the pinned version (Podman 5.7.0):

| Launch | `/etc/resolv.conf` seen in the container | `getent hosts example.invalid` |
| --- | --- | --- |
| `--network none` (P1) | the one from the image | fails in ~2 ms |
| `--dns=none` (P2) | the one from the image | fails in ~2 ms |
| default bridge, without `--dns` | rewritten by Podman with the host resolver | resolves |

In other words `--dns=none` **does not overwrite** the file of the image, and
neither does `--network none`. The contract check and `test.sh` § 5 make two assertions out of it: absence of
`nameserver` in the file seen at run time, and failure of
`getent hosts example.invalid` in less than two seconds (measured: 0.16 s end
to end, including the `podman exec` call).

## Seccomp profile: `infra/seccomp/codespace.json`

The profile is `apps/runner/infra/seccomp/runner.json` plus one rule
allowing `ptrace` (gdb), since M6-05. `src/seccomp.test.ts` fails on any
other difference. What the runner's profile denies, and why, is listed in
`apps/runner/README.md` ("The seccomp profile, tightened"); `test-hardening.sh` § 5
proves it on the image. To change the profile, change the runner's and copy
it here with the `ptrace` rule.

The deploy installs it as the instance's `/etc/quiz-codespace/<i>/seccomp.json`
(`deploy/lib.sh`); Podman copies the profile into a container's spec when
it creates it, so an existing session container keeps the old filter until
it is created again.

Regression covered by `test-hardening.sh` § 1: a control container started with the
**default** profile gives three different addresses for `main` over three
runs under gdb; with the project profile the address is stable at
`0x555555555139`. If the control stopped varying, `test-hardening.sh` would fail rather
than validate an empty assertion.

## AppArmor profile: `infra/apparmor/codespace`

### The defect (2026-09-18)

The portal VM moved to kernel **7.0.0-31-generic** on 2026-09-17. Since then
`gdb` inside a student container fails on the first `run`:

```text
warning: ptrace: Permission denied
```

with, in the kernel audit log:

```text
apparmor="DENIED" operation="ptrace" class="ptrace"
  profile="containers-default-0.66.0" pid=52042 comm="gdb"
  requested_mask="trace" denied_mask="trace"
  peer="containers-default-0.66.0//&crun"
apparmor="DENIED" operation="signal" class="signal"
  profile="containers-default-0.66.0" comm="MainThread"
  requested_mask="send" denied_mask="send" signal=term
  peer="containers-default-0.66.0//&crun"
```

Podman's built-in profile allows `ptrace (trace,read) peer=<its own name>` and
nothing more. On this kernel the traced process carries a **stacked** label,
`containers-default-0.66.0//&crun` — the runtime's profile stacked onto the
container's, `//&` being the stack separator. The bare peer name does not match
the stacked label, so both the trace and the `SIGTERM` gdb sends to its inferior
are denied.

### Why `--cap-add=SYS_PTRACE` does not help

Measured on the VM with throwaway containers started by `run-hardened.sh`:

| Run | Result |
| --- | --- |
| default (`--cap-drop=ALL`) | `ptrace: Permission denied` |
| `--cap-add=SYS_PTRACE` | **still** `ptrace: Permission denied` |
| `--security-opt apparmor=unconfined` | `Breakpoint 1, main () at t.c:1` |

The capability check is passed long before the LSM check, and it is the LSM that
refuses; `kernel.yama.ptrace_scope=1` is not the cause either, since a process
tracing its own descendant satisfies Yama. Only the AppArmor peer match is
missing. Running unconfined is not an option: it would drop every `deny` rule of
the built-in profile at the same time (mounts, `/proc` and `/sys` writes).

### What the project profile changes

`infra/apparmor/codespace` is the `containers-default` template of
containers/common, expanded with `.Name = codespace`, transcribed **rule for
rule**: every `deny` is kept as it is. Two things change, and only those:

```text
ptrace  (trace,read,tracedby,readby) peer=codespace,
ptrace  (trace,read,tracedby,readby) peer=codespace//&*,
signal  (send,receive)               peer=codespace,
signal  (send,receive)               peer=codespace//&*,
```

`//&*` matches every stacked label whose first element is this profile,
`codespace//&crun` included; the unstacked peer keeps the plain case.
`tracedby`/`readby` are the tracee's side of the mediation, and both ends carry
a label of this profile. There is **no** `ptrace peer=unconfined` and no
unqualified `ptrace,`: a student debugs their own processes, never a host
process and never another profile. The same fix in the same shape was applied
upstream to the cri-containerd profile for kernel 6.17+ stacking
([canonical/k8s-snap#2750](https://github.com/canonical/k8s-snap/pull/2750)).

The source of the template could not be fetched at the exact version the VM
reports (`0.66.0`): containers/common publishes no `v0.66.0` tag. The
transcription comes from `v0.64.2`, whose
`pkg/apparmor/apparmor_linux_template.go` is byte-identical to `main`; the file
has not changed in that window. The profile carries its own header with the
sources.

### Loading and checking it

```bash
sudo install -m 0644 infra/apparmor/codespace /etc/apparmor.d/codespace
sudo apparmor_parser -r /etc/apparmor.d/codespace   # replace: idempotent
sudo apparmor_parser -Q /etc/apparmor.d/codespace   # parse only, no load
aa-status | grep codespace
```

classroom's `deploy/bootstrap.sh` § 7bis does the install and the load, and
classroom's `deploy/push.sh` reloads it right after the `infra/` rsync, so a change to the
profile ships **without** `--bootstrap`. A container already running keeps the
profile it was started with; the next session picks the new one up.

`run-hardened.sh` passes `--security-opt apparmor=$APPARMOR`, `codespace` by
default. `APPARMOR=` (empty) drops the flag — that is what the WSL2 development
workstation, which has no AppArmor, needs — and `APPARMOR=unconfined` gives the
witness run of the table above. The engine does the same from
`CODESPACE_APPARMOR_PROFILE`; empty there too means no flag, because `podman
run` refuses a profile name the kernel has not loaded. `test-hardening.sh` § 2 asserts
that the container's label under `/proc/self/attr/apparmor/current` is
`codespace`, and skips with a note when the host has no AppArmor.

## Deviations accepted from the letter of milestone-0 § P1

None of them weakens the hardening; all of them are checked by the acceptance tests.

1. **`--dns=none` is not set when `--network none` is.** Podman 5.7 refuses the
   combination: `Error: conflicting options: dns and the network mode: none`.
   `run-hardened.sh` adds `--dns=none` as soon as `NETWORK != none`, so P2 will
   see it. With `--network none` there is no resolver anyway.
2. **`--tmpfs /run` and `--tmpfs /home/student/.cache` carry `mode=1777`.**
   Podman mounts `/run` as `mode=755 root:root` and named tmpfs without `mode`
   inherit `root:root`; the container runs as uid 1000 and could write
   neither its `user-data-dir` nor its cache (observed failure:
   `mkdir: cannot create directory '/run/code-server': Permission denied`).
   `uid=`/`gid=` are not `--tmpfs` options accepted by Podman
   (`unknown mount option "uid=1000"`), and `tmpcopyup` does not carry ownership over.
   The other flags (`rw,nosuid,nodev`) are Podman's own.
3. **Packages added to the list of milestone-0**: `libc6-dev`, `binutils`
   (real dependencies of the C toolchain), `curl` + `ca-certificates` (download
   of the `.deb` at build time, and the `/healthz` assertion of the test), `procps`, `less`.
4. **`/home/student/.local/share/code-server/coder-logs` is a symbolic
   link to `/run/code-server/logs`.** Without it, code-server raises an
   uncaught exception at start-up while trying to write its logs onto the
   read-only root. The rest of `~/.local/share/code-server` stays on
   the read-only root, so the **default** extensions directory
   is not writable — that is the point of docs/history/analyse.md § 3.2, and
   `test.sh` makes an assertion out of it.
5. **`XDG_CONFIG_HOME` is redirected to the tmpfs, but only in
   `entrypoint.sh`**, never in an `ENV` of the image. The student's shell
   keeps the default values: their `code-server --install-extension` does target
   a read-only extensions directory.
6. **`/etc/resolv.conf` is shipped by the image** (previous section), which
   milestone-0 § P1 did not ask for: without it, `--dns=none` costs five seconds on
   every failed resolution.
7. **`/etc/dpkg/dpkg.cfg.d/heig-man-pages`** re-enables `/usr/share/man` before
   the packages are installed: the `slim` image excludes it through dpkg and
   `manpages-dev` was installed without its pages. The other exclusions of the
   slim image (doc, locale, info) are kept.

## TODO(verify)

Marked according to the convention of CLAUDE.md: version concerned in parentheses.
No setting has been removed; those whose effect could not be observed are
listed here.

- `TODO(verify)` **code-server 4.137.0 / VS Code 1.137.0** — `extensions.allowed`:
  the key exists in the embedded package, but its effect (refusal of an extension
  outside the list) has not been observed. The test only checks that it is present in
  the copied settings. The barrier that holds is the read-only extensions directory,
  and that one is measured. To be checked when a real session is
  opened in a browser.
- `TODO(verify)` **code-server 4.137.0 / VS Code 1.137.0** — `chat.disableAIFeatures`:
  likewise, key present in the package, effect not observed. No chat
  extension is installed, so the impact is nil as things stand.
- `TODO(verify)` **code-server 4.137.0** — actual scope of the
  `Machine/settings.json` file: only settings with `MACHINE` or
  `APPLICATION` scope are honoured there, and the classification of each of the seven keys has
  not been collected from the minified code. Practical consequence to know:
  **a student can modify these settings from the interface during their
  session**; they are reset at the next container start since
  the `user-data-dir` is a tmpfs. Strict immutability would require
  "policy" support that code-server 4.137.0 does not expose.
- `TODO(verify)` **code-server 4.137.0** — `--disable-file-downloads` and
  `--disable-file-uploads` are indeed present in `--help` but their effect
  (drag and drop and "Download" in the context menu) requires a browser;
  that is a manual verification for milestone 1, to be recorded together with proof B.
  Second layer already planned: `allowDownUploads: false` on the SEB side
  (docs/history/analyse.md § 4.3).
- `TODO(verify)` **clangd 19.1.7 + extension 0.6.0** — does the language server
  start without `compile_commands.json` and without network? `clangd --check`
  does, on a `.c` and a `.cpp`, with the image's per-language flags
  (`test-toolchain.sh` § 5, 2026-11-15); the server started by the extension is what
  remains unobserved. The default
  configuration is placed at both paths that clangd actually reads
  (`/home/student/.config/clangd/config.yaml` in the image, and
  `$XDG_CONFIG_HOME/clangd/config.yaml` copied by the entry point, which
  the extension host inherits), but its effect has not been observed for lack of a
  session in a browser. To be taken up again at milestone 1.
- **Settled** (was a `TODO(verify)` for **webfreak.debug 0.27.0**) — no gdb launch
  configuration is shipped in the image, and that is the decision: the
  `launch.json` lives in the teacher's template repository, not in a machine file
  (§ Debugging gives the configuration to use; the image adds the program's
  terminal to whichever gdb launch it holds).
  It is there in both seed templates
  (`seed/templates/tp-pointeurs/.vscode/launch.json`,
  `seed/templates/exam-c/.vscode/launch.json`), as asked for by
  [docs/history/milestone-0.md](../../docs/history/milestone-0.md) § V1 and as observed by the
  end-to-end test ([docs/history/v1.md](../../docs/history/v1.md) § 2, step 3).
- `TODO(verify)` **VS Code 1.137.0** — `task.allowAutomaticTasks: off`
  (ADR-129 §10): that the name exists in the embedded package, and that a
  repository's `runOn: folderOpen` task does not start on opening. `test.sh`
  § 4 checks the first at the next image build; the second requires a
  browser.
- `TODO(verify)` **VS Code 1.137.0** — `workbench.secondarySideBar.defaultVisibility:
  hidden`: the key, the enumeration and the upstream default are collected from the
  embedded package, but the effect (bar absent on opening) requires a
  browser. To be observed at the next real session.
- `TODO(verify)` **VS Code 1.137.0** — `keyboard.dispatch: keyCode`: the
  declaration carries `included: jo===2||jo===3`, where `jo` is the operating
  system that was detected (`var jo = … ? 2 : … ? 1 : 3`, that is macOS / Windows /
  Linux). The key is therefore only **registered** for macOS and Linux; on a
  Windows machine it stays a key unknown to the configuration registry. The
  reader (`s.getValue("keyboard")?.dispatch === "keyCode"`) reads the raw
  configuration and should see it anyway, but that has not been
  observed. To be checked on a Windows machine, which is the platform of the exam
  room.
- `TODO(verify)` **code-server 4.137.0** — the extension host could not be
  started without a browser. `test.sh` § 6 measures the inheritance up to the **server**
  of VS Code, which is the process that forks the extension host, and collects from
  the package the fact that this fork starts from `{...process.env}`. The final link is observed
  by opening the editor: the countdown displayed **is** the proof, and
  `podman exec <container> cat /tmp/codespace-statusbar.json` makes it readable.
  Two attempts at driving a headless Chromium (chrome-headless-shell
  and Chrome for Testing 153) stopped at the management connection, without
  ever reaching the extension host connection.
- **heig.codespace-statusbar under SEB** — observed 2026-11-18 in an
  `online_seb` project: "Close" opened a second tab with an edu-ID login
  prompt and quit nothing. Since 0.4.0 a SEB session gets the quit hint
  instead (§ What it displays). `TODO(verify)` the hint in a real SEB after
  the image rebuild.

- `TODO(verify)` **VS Code 1.137.0** —
  `terminal.integrated.stickyScroll.enabled: false`: the chain of causes is
  collected from the embedded package and replayed by `test.sh`, but the effective
  disappearance of the "Use the fonts on your computer" prompt requires a
  browser. To be observed at the next real session. Accepted side effect:
  the student loses the reminder of the running command at the top of the terminal.
- `TODO(verify)` **code-server 4.137.0** — the git identity as seen **by the VS Code
  git extension**: reading the package says that `process.env` is passed
  as it is to the extension's `git commit`, and `test.sh` § 6 measures the commit on
  the command line. The "Commit" button of the interface, on the other hand, requires a
  browser; to be observed at the next real session.

- `TODO(verify)` **VS Code 1.137.0** — `window.autoDetectColorScheme`: both
  theme ids are checked in the bundled theme-defaults by `test.sh` § 4; the editor opening dark under a dark system, and
  switching live, requires a browser. Likewise the Close button opening the
  platform without the link-protection prompt: the trusted origin is in the
  served page, the absence of the dialog is to be observed.

## What P1 does not cover

- The network: `run-hardened.sh` starts with `--network none`. The closed
  `codespace` network, the nftables rules and `--add-host portal.internal` are
  task P2. The acceptance tests therefore measure no network property.
- `CAP_SYS_PTRACE` stays dropped (docs/history/analyse.md § 3.5): `gdb ./prog`
  works, `gdb -p <pid>` on a process from another terminal will not
  work. That is the decision, not a defect.
- The image size (1.61 GB) is dominated by code-server (723 MB installed).
  No effort at reduction has been made: the image is local, the `podman run`
  does not transfer it.
