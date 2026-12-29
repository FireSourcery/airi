# airi-plugin-md-memory

An extension for the [AIRI](https://github.com/moeru-ai/airi) desktop app that gives a character a folder of Markdown notes: its instruction files go into every chat, and it gets tools to read, search and write notes, and to read source code. It does for an AIRI character what `CLAUDE.md` and the file tools do for Claude Code. AIRI 0.16 connects outside MCP servers but doesn't offer their tools to the character ([moeru-ai/airi#2778](https://github.com/moeru-ai/airi/issues/2778)); an extension's tools do reach it.

## Install

1. Copy [airi-md-memory.example.json](airi-md-memory.example.json) into the character's folder as `airi-md-memory.json`, and fill it in ([Configuration](#configuration)).
2. Copy [extension/instance.example.json](extension/instance.example.json) to `extension/instance.json`, and set `config` to that file's absolute path. Git ignores it.
3. In AIRI, open Settings → System → Developer → **Plugin Host Debug**, choose **Import Folder**, and pick `extension/`.
4. Choose **Enable and Load**.

AIRI copies the folder on import, to `extensions/v1/airi-plugin-md-memory/` in its data folder. To update it, quit AIRI, copy `extension/` over that folder, and start AIRI.

## Configuration

`airi-md-memory.json`, in the character's folder. Changes apply when AIRI restarts.

| Key | Meaning |
|---|---|
| `root` | The notes folder. A relative path starts at the config file's folder |
| `instructions` | Files sent with every chat message, in order. HTML comments and frontmatter are left out. 40,000 characters at most |
| `recent` | A folder of dated notes, `YYYY-MM-DD….md`, and how many of the newest to send after the instructions. A long one is cut to its last 8,000 characters |
| `writable` | The notes and folders the character may change. Everything else in `root` is read only |
| `reference` | Folders outside `root` to read, never change: the name each has in the notes folder, and where it is. A real folder of that name is hidden. Listing or searching everything leaves them out. A code project goes here |
| `skip` | Folders to leave out when the character lists or searches a folder above them, such as originals that a note sums up. A folder in a reference folder starts with its name there, such as `Firmware/External`. The character can still name a skipped folder to look in it |
| `unhide` | Folders to read although their names start with a dot, such as `Firmware/.claude`. They are read only. Listing or searching a folder above leaves them out, as with `skip` |

## Tools

| Tool | Does |
|---|---|
| `read_note`, `list_notes`, `search_notes` | Reads the notes (`.md`, `.txt`, `.base`, `.json`) and the source code files in `root` and the reference folders. `READABLE` in [notes.mjs](extension/notes.mjs) lists every file type |
| `create_note` | Creates a note; never overwrites one |
| `add_to_note` | Adds text at the end of a note or of one section |
| `edit_note` | Replaces one piece of text that appears once |

## Limits

- **Source code is read only.** The tools that write accept only `.md` files, in the `writable` folders.
- **`skip` does not block reading.** If a folder must stay private, keep it out of `root` and the reference folders.
- **The instructions and tools reach every character in AIRI,** not only the one the folder is for. AIRI has no per-character setting for extensions.
- **The instructions are read when AIRI starts.** A memory saved later is in the file, and the character is told to read it again.
- **`edit_note` can remove text.** There is no tool to delete a note, but only version control brings back an edited one.
- **Names starting with a dot are out of reach,** such as `.git` and `.obsidian`, unless `unhide` lists the folder. A link that leads out of `root` or its reference folder is out of reach too.
- **It relies on AIRI's unpublished extension API,** which can change between versions. Built for 0.16.0; 0.17.0 loads it unchanged.

## The MCP Setup, for Later
[mcp.example.json](mcp.example.json) is the setup this extension replaced: the public [filesystem MCP server](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem), pinned to a tested version. It goes in AIRI's `mcp.json`, and is worth trying again once #2778 is fixed. `--read-only-dir` marks what the character may only read; every other folder listed can be changed, and files in it deleted. It sends no instructions, so the character card has to name the files to read.

## Test

```
pnpm -F @proj-airi/airi-plugin-md-memory test:run
```
