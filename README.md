# Notula

A Notational Velocity-style notes workspace for tmux. Type to find a note,
press Enter to open it or create it, and just write. Notes are plain Markdown
files in a folder; the editor is whatever is in `$EDITOR`.

```
┌──────────────────────────┬──────────────────────────┐
│ $EDITOR                  │ notula-view              │
│ (the note you're on)     │ (live preview, images)   │
└──────────────────────────┴──────────────────────────┘
   prefix g: search / new note     prefix i: insert an image
```

## Requirements

- tmux, in [kitty](https://sw.kovidgoyal.net/kitty/) (images use kitty's
  graphics protocol)
- [Bun](https://bun.sh), for the preview and the image picker
- [fzf](https://github.com/junegunn/fzf), [ripgrep](https://github.com/BurntSushi/ripgrep)
  and [fd](https://github.com/sharkdp/fd), for search and the image picker
- Optional: ImageMagick (`magick`) for converting images in the preview
  (macOS falls back to `sips`); `exiftool` for photo details off macOS

## Install

```sh
git clone https://github.com/rheinardkorf/notula.git notula
cd notula
bun install                          # the preview's Yowazi dependencies
ln -s "$PWD/bin/notula" ~/.local/bin/notula   # or anywhere on your PATH
```

In `~/.tmux.conf`:

```tmux
set -g allow-passthrough on             # images from panes reach kitty
run-shell /path/to/notula/notula.tmux   # where you cloned it
```

## Use

```sh
notula            # notes window for the current folder
notula ~/notes    # ...for a folder: opens inbox.md at the end
notula idea.md    # ...for a file's folder, opening that file
```

Inside tmux this adds a window to the current session. Outside tmux it
creates a session named after the folder and attaches.

To quit Notula, quit your editor (`:q` in Vim): the notes window closes.

### Search: `prefix g`

A popup over every `.md` file in the folder, matching file names and
content lines.

| Key | Does |
| --- | --- |
| Enter on a match | Opens that note at that line |
| Enter with no match | Opens `<slug-of-query>.md`, creating it when you save |
| Option-N (Alt-N) | Same, even when notes match |
| Enter on an empty query, Esc | Closes the popup |

The slug is the query lowercased with everything else turned into `-`, so
`Trip to Japan!` becomes `trip-to-japan.md`. If that file exists it's opened,
never duplicated. Search `inbox` to get back to the inbox.

### Images: `prefix i`

A picker over images in the notes folder (listed first) and in
`~/Downloads`, `~/Desktop` and `~/Pictures`, newest first by the date the
photo was taken (from Spotlight on macOS, else modification time). Type a
name or a date such as `2009-09` to narrow it. The preview shows the image,
then the date, camera and exposure.

Enter copies the image into the folder's `files/` (unless it's already in the
notes folder) and pastes `![name](files/name.jpg)` at the cursor in the
editor. Links are relative, so the folder stays self-contained.

### Preview

`notula-view` renders the note with its images, reloads when the file is
saved, keeps your scroll position, and follows the end of the note while you're
at the bottom.

| Keys | Scroll |
| --- | --- |
| `j` `k`, arrows, Enter | a line |
| `d` `u`, Ctrl-D Ctrl-U | half a page |
| Space `f` PgDn / `b` PgUp | a page |
| `g` Home / `G` End | top / bottom |
| `r` | reload |
| `:42` Enter | show source line 42 at the top (what scroll sync sends) |
| mouse wheel | scroll (hold Shift to select text) |

## Configuration

tmux options, set before the `run-shell` line:

```tmux
set -g @notula_key g                                     # search key
set -g @notula_image_key i                               # image key
set -g @notula_image_dirs "~/Downloads ~/Desktop ~/Pictures"
```

Preview style, in `$XDG_CONFIG_HOME/notula/config.json`
(`~/.config/notula/config.json`):

```json
{ "style": "catppuccin-mocha.json" }
```

`style` is a glamour JSON theme (the format glow uses, so glow themes work),
relative to that folder or absolute. Links show their URL after the link
text, `text (url)`; a link with a title shows the title instead of its text,
`title (url)`. `"expand_links": false` shows the text (or title) only.

## Your editor

Any editor works if it:

1. opens a file at a line: `$EDITOR +<line> <file>`;
2. **autosaves**, because opening another note replaces the editor pane;
3. **reloads files changed on disk**, so something appending to the inbox
   isn't overwritten by the next save.

Neovim, in your config (Notula sets `NOTULA_DIR` in the editor pane):

```lua
if vim.env.NOTULA_DIR then
  vim.api.nvim_create_autocmd({ "InsertLeave", "TextChanged", "FocusLost", "BufLeave" }, {
    callback = function()
      if vim.bo.modified and vim.bo.buftype == "" and vim.fn.expand("%") ~= "" then
        vim.cmd("silent! write")
      end
    end,
  })
  vim.uv.new_timer():start(1000, 1000, vim.schedule_wrap(function()
    if vim.fn.mode() ~= "c" then vim.cmd("silent! checktime") end
  end))
  -- Optional: keep the preview in step with the editor's scrolling.
  local preview, last = "", nil
  local sync = vim.uv.new_timer()
  vim.api.nvim_create_autocmd({ "WinScrolled", "CursorMoved", "CursorMovedI", "BufWinEnter" }, {
    callback = function()
      sync:stop()
      sync:start(30, 0, vim.schedule_wrap(function()
        if preview == "" then
          preview = vim.fn.system({ "tmux", "show-options", "-wqv", "-t", vim.env.TMUX_PANE or "",
            "@notula_preview" }):gsub("%s+$", "")
        end
        local top = vim.fn.line("w0")
        if preview == "" or top == last then return end
        last = top
        vim.system({ "tmux", "send-keys", "-t", preview, ":" .. top, "Enter" })
      end))
    end,
  })
end
```

**Scroll sync (optional).** The last part keeps the preview in step with the
editor: whenever the editor's view moves, it sends the top visible line to
the preview pane as `:<line>` Enter, and the preview shows that line at its
top. Near the end of a note the preview can be taller (images, wrapped
lines), so it stops at its own end. Scrolling the preview yourself still
works; the next editor scroll takes over again. Any editor that can run a
command when it scrolls can do the same:
`tmux send-keys -t "$(tmux show-options -wqv @notula_preview)" :42 Enter`.

**Quitting the editor quits Notula:** the notes window closes. If Notula
started its own session (run outside tmux), that ends it too.

## How it works

Notula is a few shell scripts glued together by tmux; there's no daemon.

- `bin/notula` creates the window and stores its state as tmux window
  options: `@notula_dir` (the folder), `@notula_file` and `@notula_line` (the
  note to open). Any window with `@notula_dir` set is a notes window, whatever
  it's called.
- `libexec/notula-editor` runs in the left pane: a loop that opens
  `@notula_file` in `$EDITOR`.
- `libexec/notula-preview` runs in the right pane: a loop that runs
  `notula-view` on `@notula_file` and restarts it when that option changes.
  It waits if the note doesn't exist yet.
- `libexec/notula-search` (the popup) sets `@notula_file` and `@notula_line`,
  then restarts the editor pane on the new note; the preview follows by
  itself.
- `libexec/notula-image` copies the chosen image and pastes the link into
  the editor pane with a tmux bracketed paste, so any editor inserts it as
  text.
- `src/image-tools.js` gives the picker its dated list, photo info and
  relative link paths.
- The rest of `src/` is the viewer (`notula-view`), built on Yowazi's
  [`@yowazi/singi`](https://www.npmjs.com/package/@yowazi/singi) and
  [`@yowazi/rangi`](https://www.npmjs.com/package/@yowazi/rangi). Images use
  kitty's Unicode placeholders: the image data is sent to kitty once, and the
  placeholder cells are ordinary text that scrolls with the note.

## Try it

```sh
notula example
```

The inbox points to `commonmark.md`, a note that uses every Markdown feature
the preview renders.

## License

MIT. See [LICENSE](LICENSE).
