Edit a file in bb instead of only reading it. It applies to every place where bb opens a file: chat links, the file search, and `bb thread open`. The editor is Monaco, the editor from VS Code.

## What you get

- Tap the Save icon in the file bar to write your edits, including on mobile. Cmd+S, or Ctrl+S on Linux and Windows, also saves. If the file changed on disk since you opened it, the save stops and offers Reload or Overwrite.
- Find in file with Cmd+F or Ctrl+F, multiple cursors, block selection, bracket matching, and code folding.
- Syntax highlighting for about 86 common file types.
- A file tree that you toggle from the file bar. Filter by path, expand directories, and open another file. Right-click a row to copy its absolute path, relative path, or filename.
- A **Code** tab in the right panel of every thread with an environment. The file tree stays open on its left, rooted at the thread's workspace, and the tab reopens the last file you had open in that thread.
- A **Changes** list above the tree with the thread's changed files. A change opens as an editable inline diff, and the file bar toggles between the diff and the plain file.
- Back and forward through opened files and definition jumps with Ctrl+- and Ctrl+Shift+-, the file bar arrows, or the mouse buttons.
- Go to file with Cmd+P opens a fuzzy file picker inside the Code tab. bb's Quick open file also defaults to Cmd+P, so run `bb settings keyboard set file.quickOpen disabled` to hand the key to the Code tab.
- Go to definition with F12 or Cmd+click, Peek Definition, and hover info for TypeScript and JavaScript, across files. These use the `typescript` package installed in the workspace.
- Command palette actions for fold, unfold, sort selected lines, and copy the path of the current file.
- Colors that follow your bb theme, including light and dark switches and custom palettes.

## How it works

The plugin claims common code, configuration, and text extensions, plus `Dockerfile`, `.env` and their variants such as `Dockerfile.dev` and `.env.local`. Binary files such as images and PDFs stay with bb's own preview, and so do Markdown and HTML files, which bb renders with a Preview/Raw toggle. Files larger than 8 MB open in the read-only preview.

To change the opener for one file type, go to Settings and open File openers. Right-click a file link for a one-off Open with choice.

Go to definition and hover come from the workspace's own `tsserver`, which the plugin starts on the machine that hosts the workspace and stops after 15 minutes idle. A workspace without `typescript` installed gets no definitions. Find references and type checking are not available, and other languages have no definitions.
