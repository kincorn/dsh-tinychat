# Tinychat

> A lightweight chatbox alternative: flexible system prompts and on-demand tool sets — your companion for getting more from premium models.

**Tinychat** turns DSH into a light, nimble chatbox: by default it carries only what you type, with no extra prompts, tool schemas, or environment lines. Turn on only what you need — flip a switch and the next request uses the new setup, while earlier turns stay untouched.

## Is it for you?

- **Save tokens on premium models**: tired of paying for tool schemas you never use on a simple question? Tinychat keeps them all tucked away by default.
- **Control what the model sees**: web search, file access, Bash, date/environment info, and whether `AGENTS.md` is read at all — each with its own switch.
- **Change the tone**: three built-in personas — Assistant, Architect, Programmer — plus your own custom system prompts. Delete the ones you never use.
- **Start clean**: with the "None" persona and every switch off, the model receives only your message. Zero extra overhead.

## Get started in three steps

1. **Pick the mode**: choose "Tinychat" when creating a session (or set it as default under Settings → Agent presets).
2. **Switch on what you need**: six icons sit to the left of the composer — 🌐 Web, 📁 Files, `>_` Bash, 🕐 Environment, then 📄+person for user-level `AGENTS.md` and 📄 for project-level `AGENTS.md`. Hover for a description, click to toggle. The persona dropdown next to them changes roles on the fly.
3. **Set the defaults**: under Settings → Tinychat, configure the initial switches, tool granularity, persona text, `AGENTS.md` defaults, and environment options for new sessions. The plugin version appears at the bottom of the page.

Switch changes take effect on the **next request** and never rewrite earlier turns.

## What the four tool switches do

| Switch | What the model gains when on |
|---|---|
| 🌐 Web | Search and fetch web pages (`web_search` / `web_fetch`) |
| 📁 Files | Read workspace files; optionally image reading, directory listing, writing, and editing |
| `>_` Bash | Run terminal commands (PowerShell on Windows) |
| 🕐 Environment | Inject the current date and, if you opt in, weekday, location, and device |

- With **Files** or **Bash** on, the model is told where the workspace root is, so it can work directly in your current project.
- **Web** only declares that searching is available; it never forces the model to search.
- **Environment** adds just a date line by default; weekday, location, and device appear only if you enable them in Settings.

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

| Switch | What is read once it is on |
|---|---|
| User-level AGENTS.md | `$DSH_HOME/AGENTS.md` and `$DSH_AGENTS_HOME/AGENTS.md` |
| Project-level AGENTS.md | Every `AGENTS.md` from the project root down to the directory you opened |

While a switch is off the file is neither read nor injected, so the model never sees it. Once on, DSH's native mechanism still does the reading and injecting, exactly as it does for any other session.

The reason for this default: a user-level `AGENTS.md` applies to every project, so it is easy to have it slip into a conversation without noticing. Off by default means only what you hand over is carried.

The switches are **per session**, flipped from the last two toolbar icons (📄+person is user-level, 📄 is project-level); the same pair in Settings only sets the default for **new** sessions.

Content already committed to a session's history is not removed by closing a switch — history is never rewritten, which matches how DSH itself behaves.

## Good to know

- **The key to saving tokens**: leave a switch off unless you actually need it — keep 🌐 off when you're not searching, and both `AGENTS.md` switches off when your project has no conventions to share.
- **Images**: `read_image` is a Files sub-option; whether the model can understand an image also depends on whether your profile has a vision bridge plugin installed.
- **Directory listing**: DSH has no native `list` tool, so the Files sub-option uses `glob`.
- **Per-session memory**: the four tool switches, the two `AGENTS.md` switches, and the persona are remembered per session and survive a DSH restart; Settings only affects **new** sessions.