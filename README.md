# Tinychat

English | [中文](docs/README.zh.md)

[![npm version](https://img.shields.io/npm/v/dsh-tinychat)](https://www.npmjs.com/package/dsh-tinychat)
[![License: MIT](https://img.shields.io/github/license/kincorn/dsh-tinychat)](LICENSE)

**Tinychat** turns DSH into a lightweight, flexible chat box:  it sends only what you type, with no extra prompt bloat or additional token usage. When you need tools such as web access, file operations, or command execution, click the button beside it to enable them instantly and mix and match them freely. You can also choose a suitable persona and inject your own custom system prompt.

![Tinychat toolbar in the DSH composer](docs/screenshots/toolbar-light.png)

## Installation

Requires DSH **0.3.0-rc.4 or newer within 0.3.x, or any 0.4.x release** (`engines.dsh: >=0.3.0-rc.4 <0.5.0-0`).

**DSH Desktop / web interface**

1. Open **Plugins → Add plugin**.
2. Enter `dsh-tinychat`, choose **Install**, then **Enable now**.
3. Select **Tinychat** when creating a new session.

**Command line (`web` profile)**

```sh
dsh plugin --profile web add dsh-tinychat
```

Restart that `dsh web` process after installation. On DSH Desktop, install from the in-app Plugins page; the command-line method only changes the `web` profile.

The npm package ships prebuilt JavaScript, so it needs no local build step or runtime dependencies. If a release was published within the last 24 hours, pnpm's release-age policy may select the previous version; pin the version explicitly when needed, for example `dsh plugin --profile web add dsh-tinychat@<version>`.

## Is it for you?

- **Save tokens on premium models**: tired of paying for tool schemas you never use on a simple question? Tinychat keeps them all tucked away by default.
- **Control what the model sees**: web search, file access, Bash, computer use, date/environment info, and whether `AGENTS.md` is read at all — each can be controlled separately.
- **Change the tone**: three built-in personas — Assistant, Architect, Programmer — plus your own custom system prompts. Delete the ones you never use.
- **Start clean**: with the "None" persona and every switch off, the model receives only your message. Zero extra overhead.

## Get started in three steps

1. **Pick the mode**: choose "Tinychat" when creating a session (or set it as default under Settings → Agent presets).
2. **Switch on what you need**: the toolbar has five switches — 🌐 Web, 📁 Files, `>_` Bash, 🕐 Environment, and the pointer-icon **Computer use** — followed by the persona dropdown. Hover for a description, click to toggle.
3. **Configure settings**: under Settings → Tinychat, configure the initial switches, tool granularity, persona text, `AGENTS.md` reading scope, and environment options. The plugin version appears at the bottom of the page.

Switch changes take effect on the **next request** and never rewrite earlier turns.

## What the five tool switches do

| Switch         | What the model gains when on                                                            |
| -------------- | --------------------------------------------------------------------------------------- |
| 🌐 Web         | Search and fetch web pages (`web_search` / `web_fetch`)                                 |
| 📁 Files       | Read workspace files; optionally image reading, directory listing, writing, and editing |
| `>_` Bash      | Run terminal commands (PowerShell on Windows)                                           |
| 🕐 Environment | Inject the current date and, if you opt in, weekday, location, and device               |
| Pointer icon / Computer use | Use DSH's computer-use tools (`cua_run_code` / `cua`) to inspect and operate desktop apps; off by default |

- With **Files** or **Bash** on, the model is told where the workspace root is, so it can work directly in your current project.
- **Web** only declares that searching is available; it never forces the model to search.
- **Environment** adds just a date line by default; weekday, location, and device appear only if you enable them in Settings.
- **Computer use** only decides whether this session exposes DSH's computer-use tools. It never bypasses DSH's per-app access approval, system mouse/keyboard approval, or safety confirmations; if computer use is disabled in DSH, this switch alone cannot grant that capability.

## Personas: how the model talks

A persona is the system prompt the model receives before every turn. Tinychat ships four:

- **None**: no prompt at all — clean reasoning, or bring your own context.
- **Assistant** (default): direct answers, no filler, in your language.
- **Architect**: clarifies constraints first, then gives a solution with trade-offs and risks called out.
- **Programmer**: practical code and plans, with prerequisites and edge cases stated.

Built-in prompts are **editable** (with a "Restore default" to undo), and you can add your own custom personas. Everything happens inline in Settings — no browser dialogs.

Don't need a built-in persona? Click **Delete** next to it: it leaves the dropdown, moves to the "Deleted" section in Settings, and can be restored at any time. **Deleting never discards a prompt you edited**, so restoring brings your text back. Only "None" cannot be deleted — it is the one zero-prompt option. Sessions that were using a deleted persona fall back to "None" instead of paying for a prompt you removed.

## About AGENTS.md

`AGENTS.md` is the long-form note you leave for the agent (project conventions, code style, and so on). Tinychat splits it into **two switches, both off by default**:

| Switch                  | What is read once it is on                                               |
| ----------------------- | ------------------------------------------------------------------------ |
| User-level AGENTS.md    | `$DSH_HOME/AGENTS.md` and `$DSH_AGENTS_HOME/AGENTS.md`                   |
| Project-level AGENTS.md | Every `AGENTS.md` from the project root down to the directory you opened |

While a switch is off the file is neither read nor injected, so the model never sees it. Once on, DSH's native mechanism still does the reading and injecting, exactly as it does for any other session.

The reason for this default: a user-level `AGENTS.md` applies to every project, so it is easy to have it slip into a conversation without noticing. Off by default means only what you hand over is carried.

The two `AGENTS.md` switches live under Settings → Tinychat and are no longer in the composer toolbar. They are **profile-level settings** that apply to every Tinychat session from the next request; both are off by default.

Content already committed to a session's history is not removed by closing a switch — history is never rewritten, which matches how DSH itself behaves.

## Good to know

- **The key to saving tokens**: leave a switch off unless you actually need it — keep 🌐 off when you're not searching, and both `AGENTS.md` switches off when your project has no conventions to share.
- **Images**: `read_image` is a Files sub-option; whether the model can understand an image also depends on whether your profile has a vision bridge plugin installed.
- **Directory listing**: DSH has no native `list` tool, so the Files sub-option uses `glob`.
- **Per-session memory**: the five tool switches and the persona are remembered per session and survive a DSH restart. The two `AGENTS.md` switches are profile-level settings under Settings → Tinychat and apply to every Tinychat session from the next request. Settings only sets the initial values of the five tool switches and persona for **new** sessions; those defaults are snapshotted when the session is created, so later settings edits never rewrite an existing session.

## Data and permissions

- Tinychat has no telemetry and makes no network requests of its own. Web tools are exposed only after you enable **Web**.
- Plugin settings are saved in your DSH profile, and per-session toolbar state is stored in DSH's storage domain.
- `AGENTS.md` is read only after you enable the relevant switch. File, image, and terminal tools stay hidden until you enable them for the session.
- **Computer use** is off by default. Even when enabled here, DSH's global computer-use switch and per-app approvals still control what the model may inspect or operate.
- The package has no runtime npm dependencies.
