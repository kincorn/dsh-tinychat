# Tinychat

> A lightweight chatbox alternative: flexible system prompts and on-demand tool sets — your companion for getting more from premium models.

**Tinychat** turns DSH into a light, nimble chatbox: by default it carries only what you type, with no extra prompts, tool schemas, or environment lines. Turn on only what you need — flip a switch and the next request uses the new setup, while earlier turns stay untouched.

## Is it for you?

- **Save tokens on premium models**: tired of paying for tool schemas you never use on a simple question? Tinychat keeps them all tucked away by default.
- **Control what the model sees**: web search, file access, Bash, and date/environment info each have their own switch, ready whenever you are.
- **Change the tone**: three built-in personas — Assistant, Architect, Programmer — plus your own custom system prompts.
- **Start clean**: with the "None" persona and all four switches off, the model receives only your message. Zero extra overhead.

## Get started in three steps

1. **Pick the mode**: choose "Tinychat" when creating a session (or set it as default under Settings → Agent presets).
2. **Switch on what you need**: four icons sit to the left of the composer — 🌐 Web, 📁 Files, `>_` Bash, 🕐 Environment. Hover for a description, click to toggle. The persona dropdown next to them changes roles on the fly.
3. **Set the defaults**: under Settings → Tinychat, configure the initial switches, tool granularity, persona text, and environment options for new sessions. The plugin version appears at the bottom of the page.

Switch changes take effect on the **next request** and never rewrite earlier turns.

## What the four switches do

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

## About AGENTS.md

If you keep an `AGENTS.md` in your project, Tinychat follows DSH's native mechanism and reads it automatically — both your user-level file and the project chain. **No setup needed, no switch to flip.**

## Good to know

- **The key to saving tokens**: leave a switch off unless you actually need it — keep 🌐 off when you're not searching.
- **Images**: `read_image` is a Files sub-option; whether the model can understand an image also depends on whether your profile has a vision bridge plugin installed.
- **Directory listing**: DSH has no native `list` tool, so the Files sub-option uses `glob`.
- **Per-session memory**: the four switches and the persona are remembered per session and survive a DSH restart; Settings only affects **new** sessions.
