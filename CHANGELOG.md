# Changelog

## Unreleased

- Adapt the Android companion to the 1.0 research workflow, with attempts,
  linked tasks, and agent handbacks.
- Add opt-in, pinned HTTPS phone access and Tailscale remote pairing.
- Keep project lists responsive while a folder's availability is checked.
- Close gaps in the phone gateway: a client that stalls in the TLS handshake
  holds only its own connection (not every later one for five seconds each),
  and a malformed Content-Length or a request address that is not ASCII is
  answered with an error and no longer crashes the connection's thread.
- A file or image request whose path has a NUL byte is refused (403) like a
  path outside the project, not answered with an internal error.
- Keep a stranger from holding the phone gateway: a connection has 30 seconds
  for its TLS handshake and its whole request and is shut down after that, and
  one address holds at most eight of the sixteen connections, so the paired
  phone still gets in; a client that connects and drops no longer fills the log.
- Add a LaTeX editor for the project's .tex drafts (task V17). **Edit** on a
  draft's page, or on a row of the paper under **Figures and claims**, opens it
  as a page of its own with **Save** and **Undo this save**, and links into the
  files it brings in with \input. A save changes only the text that was edited,
  keeps a backup of the replaced file, and refuses to overwrite a file that
  changed elsewhere meanwhile, keeping what was typed. A file that is not
  plain UTF-8 text, or that a script writes, opens read-only and says why.
- Show **Manuscript** in the sidebar (⌘4 on the Mac) after **Figures and
  claims**. It lists the project's .tex drafts, each main file with the files
  it brings in sitting indented under it, with how many passages have a
  supporting file; a path opens the editor, whose **Back** returns to the list.
- Add **New draft** to **Manuscript**: start a Chinese paper, an English paper
  or a chapter file in a folder of the project, with an optional title, and
  have the editor open on it. A chapter can be added to its main file's \input
  lines, before the appendix or the bibliography. Every new paper is A4.
  A name TeX or the history cannot take is refused before anything is written.
- Tie a passage of a draft to its supporting file: select text in the editor
  and choose **Link a supporting file**, with a search over the project's
  files and an optional note. The link is kept in the project's own record,
  apart from the .tex, and the passage is found again after the text around it
  changes, including a paragraph cut and pasted elsewhere. When its words
  change it is marked **Needs review**; nothing moves until the researcher
  chooses **Still holds**, **This is the passage** or **Withdraw the link**.
- Show these links where they matter: a file's page lists **Passages it
  supports** and opens the draft at each one; **Figures and claims** counts the
  passages with supporting files and those that need review. A claim of the
  paper that lies inside such a passage says "Supporting file declared by a
  person", in a column of its own, and keeps its missing-source warning:
  a declaration is not a source the app has seen.
- In a team project, a member's link of a passage to a supporting file waits
  as **Awaiting approval** in their working copy and goes to the PI at sync as
  one **Supporting-file links** proposal; approving it adds the links to the
  official record under the member's name, returning it takes them back, and
  no conflict copy is left. Members should update before the PI's first link,
  since an older engine refuses a snapshot that holds the new record.
- Add **Export PDF** beside **Save** and on a draft's own page: one latexmk run
  with pdfLaTeX, XeLaTeX or LuaLaTeX, chosen per main file, started only by the
  researcher's click and confined by a macOS sandbox to the project, the TeX
  installation and the fonts, with no network and no shell escape. The PDF goes
  to the project's document folder and is listed as the draft's exported PDF;
  a PDF that is not the last export is replaced only after asking. TeX is not
  installed by Research OS.
- Explain a failed export in plain words: the first errors with their file and
  line, a link into the editor for each, a missing package, a package that
  needs an external program, a file the sandbox refused, and characters the
  font does not have, so that a PDF with gaps is not reported as clean.
- Write in the editor like on a page: the text sits in a centred column, the
  title block, abstract, headings, lists, formulas, figures with editable
  captions and quiet chips stand in place of LaTeX commands, and the
  word count and save state sit under the text. Typing, pasting and deleting
  keep the file's LaTeX valid, and **Show code** at the top of the right column
  shows the whole file as written; a file the edit view cannot show safely
  opens as code and says why.
- Show the page as the PDF prints it: headings, captions, figures, tables and
  references numbered and named as the document's class and language do,
  paragraphs indented and spaced as set, a PDF figure shown by its first page.
- Fill in tables in the edit view like in Word: each cell is typed in place,
  Tab and Shift-Tab move between cells (Tab in the last cell adds a row), a
  paste from a spreadsheet fills the cells, and **Table** in the right column
  adds and deletes rows and columns and sets the header, each one step of undo.
  A table with merged cells stays code.
- Add **Format** at the top of the editor's right column: bold, italic and
  underline (⌘B, ⌘I, ⌘U), font and size, chapter, section and subsection
  headings, alignment, quotes and page breaks, and inserting a figure from the
  project's images, a table, a formula, a list, a footnote, a citation from the
  project's .bib, a table of contents, a cross-reference or a web address.
  Each writes the LaTeX the command would and is one step of undo.
- Add **Layout** beside **Format**: paper, margins, columns, page numbers,
  links, body size, line spacing, first-line indent, paragraph spacing,
  heading numbering, caption names (Figure and Table, or their Chinese forms)
  and figure and table numbering, and the **Document details** (title, author,
  date) of the main file. Each is read from the preamble and changed in place
  as one step of undo; a setting written by hand is shown with its line and
  never overwritten.
- Keep typing fast in a very long paper, and keep the editor's small text at
  12 px or more.
- A finished agent run is no longer recorded as 'ended without a result' when a
  descendant sharing the output pipe writes into the middle of the result line;
  the stream parser now recovers the program's JSON object from such a line
  (task V18, DESIGN 17.3).
- Draft a new attempt's description from the chosen files in the background:
  **Generate draft** now starts the work and the page asks for the result every
  two seconds, so a draft that takes the model longer than a minute no longer
  fails with "Load failed" in the app's window; a refusal about the chosen
  files is still said at once (task V18, DESIGN 16.5).
- A request the engine does not answer no longer leaves the page waiting for
  ever: a read gives up after half a minute, a change after 45 seconds, and
  then says the change may or may not have been made instead of repeating it;
  after two seconds the top bar says the page is waiting. Pushes to GitHub, PDF
  export, team sync, migration and switching projects keep their own time
  (task V18, DESIGN 23.2).
- When the engine stops answering, the page no longer asks every two seconds
  and never has two questions out at once: it waits 2, 4, 8, 16 and then 30
  seconds between tries, and from the third miss the top bar says it cannot
  reach Research OS and is trying again (task V18, DESIGN 23.3).
- **Generate draft** no longer waits for ever: the page asks after 2, 2, 4, 4
  and 8 seconds and then every 10, puts up with two failed asks in a row,
  gives up after 10 minutes, and while a draft is made a **Stop waiting** link
  lets you stop at once (the model may still run to the end, but its result is
  not used) (task V18, DESIGN 16.5).
- When a long step -- a push to GitHub, a PDF export, a team sync, a
  migration -- outlasts the app window's patience, the page no longer says it
  failed: it says it is not known whether it went through and asks you to
  check first (task V18, DESIGN 23.2).
- The side panel now announces itself as a dialog named by its title and, for
  keyboard and VoiceOver users, takes the focus when a new item opens in it
  and gives it back to the control you came from when it closes; the page
  behind stays usable and a refresh of the same item does not move the focus
  (task V18, DESIGN 23.5).
- Stopping the service and four questions about an old index, a copied
  folder and a records file are now asked inside the page, not in the
  system's grey box, with Cancel as a quiet link; when something would be
  given up, the confirming button is the plain one and the focus starts on
  Cancel; Esc and a click outside say no, and Tab stays in the question
  (task V18, DESIGN 23.6).
- The questions on the route map, the relationship map and a node page
  (rearranging, deleting or proposing to delete a line, marking a link as
  wrongly extracted, setting aside an unreadable position record) are
  now asked inside the page too, with the confirming button plain when
  something would be given up (task V18, DESIGN 23.6).
- Ask the writing desk's, the LaTeX editor's and the desk's one-off questions
  (removing, deleting, undoing, discarding) in the page, not the system box;
  only "leave with unsaved changes?" still uses it (task V18, DESIGN 23.6).
- Undoing an agent run now checks each file it puts back against the copy
  taken before the run: one that does not match is listed as not restored
  (verify_failed), and a new file that is still in place after being moved
  away is listed as not moved (move_failed), instead of both being reported
  as done (task V18, DESIGN 23.7).
- The answer to previewing or doing the undo of an agent run now also names
  what that undo cannot reach, taken from the run's own before and after
  pictures: a picture cut at the file limit, files with no copy because they
  are over 16 MB or the copies reached their budget, and a change in git. The
  page shows it in a following change (task V18, DESIGN 23.8).
- Undoing a run now says, before you confirm and again in the result and in
  the run log, what the undo cannot reach, and says plainly when a file was
  written back but does not match the copy from before the run, or when a new
  file is still in its place after being moved away (task V18, DESIGN 23.8).
- The project home now refreshes without reading every note and report again
  when nothing in them changed; a document edited a moment ago is always read
  fresh (task V18, DESIGN 23.9).
- VoiceOver now reads status messages as they change, errors at once, and
  says when an AI agent run starts, waits for you, ends, fails or is stopped
  (task V18, DESIGN 23.10).
- Small grey, olive and ochre text is slightly darker so it is easier to
  read; nothing else about the palette changes (task V18, DESIGN 8.2).
- The one primary button of a surface is set in a heavier weight so it is
  easier to pick out (task V18, DESIGN 21.8).
- Text sizes across the page now come from one short scale; no size moved
  by more than a third of a pixel (task V18, DESIGN 21.8).
- Add the engine of a Seminar (研讨会, task V19, DESIGN 24.1): four AI roles
  discuss a question about chosen notes, reports and .tex files through the
  installed Claude Code with all its tools off, and a moderator sums up; the
  Seminar page and its routes build on it.
- Add the routes of the Seminar (研讨会, task V19, DESIGN 24.2): one seminar
  per project plays in the background, can be asked for and cancelled by id
  and kept ten minutes, and its report is saved as a new result when it is
  done; the Seminar page uses them.
- Show **Seminar** in the sidebar (task V19, DESIGN 24.3), after **Data and code**: choose up to 12 notes, reports
  or drafts, ask a question, and four AI roles played by Claude Code discuss it while a moderator sums up, shown
  as they speak, with **Stop** and, when it is done, a link to the saved report. The first start says once that
  the chosen files go to Anthropic through Claude Code.

## 1.0.0 — 2026-10-31

First stable release. Research attempts connect tasks, agent handbacks,
reports, and the researcher's assessment. Project home brings ongoing work
and decisions into view; the paper's figures and tables show their sources
and missing links. Settings, wording, and navigation are consistent across
the English and Chinese interfaces.

This release includes the writing workspace, optional AI agents, typed file
registration, variable cards, literature abstracts, and PI review introduced
in earlier versions. See the README for the current product overview.

- Keep the engine's JSON nesting limit consistent with the Mac app on Python
  3.14 as well as earlier Python versions. An excessively nested settings
  file is ignored rather than producing a different language in each view.

- Say that **the reason changed** when an attempt's research assessment keeps its
  status and gets another reason (on the attempt's timeline, in its panel, in a
  proposal and in the comparison of two versions), instead of "from Pending to
  Pending"; the comparison also follows the page's language.
- Open every side panel at its top, whatever the one before it was scrolled to;
  a panel that is only read again keeps its place.
- Take the box of notes and reports off **Figures and claims**, whose "it" had
  nothing to refer to; a report that names a figure or table is on that figure's
  own page.
- List every draft set as the paper on **Figures and claims**, also one the
  index does not read (the project overview) or whose file has gone, so that it
  can be taken back.
- Say "This draft has no claims." when a draft set as the paper is opened and
  holds none, instead of an empty box; when every file set as the paper has
  gone from the project, say so under **Claims** and do not tell to expand a
  draft.
- Keep the section "Change in Settings" names at the top of **Settings** while
  the AI agents list above it is still being read; scrolling by hand is never
  taken back.
- Show only the first eight files of a task's opened **Process files** group,
  with **N more** for the rest, as every other group of files does; a task can
  register hundreds of them.
- Add a **Settings** page at the foot of the sidebar for this Mac: the AI
  agents, the local model for drafting, online lookup and the interface
  language each have one form there, with the storage and routes they had.
  Project home, Literature and the attempt form link to it instead of holding
  a form of their own.
- Add **New variable card** to the Variables page. It makes the draft with
  the code `researchos variable new` runs, says the id rules in words and
  opens the new card; the page no longer sends anyone to a terminal.
- Make **Stop service** name the AI agent runs that are still going, with the
  task, agent and model, and say what stopping does to them: their programs
  are ended, the runs are recorded as interrupted, and their changes stay.
- List the researcher as an owner in a project of one person, so a task can be
  given to oneself when no name is set.
- Add optional research context to existing result records, whether written
  by a person or an AI agent: question, method, finding, limits, next step,
  explicit attempt and variable-version links, and file purposes.
- Let a task use an earlier result as background. AI runs retain that
  background separately from their own findings; missing materials and changed
  variable versions remain visible for review.
- Reuse the existing attempt form, variable draft import, and team proposal
  review. A suggested attempt needs saving, variable imports remain drafts,
  and members submit changes for PI approval. File associations can be read
  from the linked file and variable views.

## 0.5.0

### Files from AI agents

- Give each task a process folder for its process files: the one-off scripts,
  check output, downloaded sources and scratch data an agent writes only to
  carry out the task. By default it is `work/<date>-<task name>/`, shared by
  the task's later runs, and **Output folders** lists its location as
  **Process files**. The index skips it and its files are not outputs.
- Tell each agent where every kind of file goes, which process folder and
  subfolder name are its task's, and that nothing is created under
  `research/`. The result record is the task's one report: a document you
  asked for goes to the documents folder, the record stays short, the agent
  names files in it where they matter and adds no list of its outputs, and
  Research OS appends the section **Registered output files**.
- Sort the files each run created after it ends: Research OS's own records,
  registered outputs, process files, caches, and the rest. A task whose runs
  that were not undone left files nobody registered says so in its row, for
  example **3 new files not registered**, with **Register…** to review them.
- Register a file that a run created and nobody registered, from the lists
  that **Register…** (in a task's row) and **Register files from earlier
  runs…** open: wherever the file lies, as a kind you choose. A file you wrote
  yourself is not offered and cannot be registered from the page. Remove a
  registration without touching the file. In a team, a member's changed
  registrations are offered in **Submit changes** like a changed task. A task
  holds up to 1,000 registered files.
- Show a task's files in its row under **Task outputs**: the registered files
  grouped by kind, each opening in the file panel (figures with a small
  preview) and each with **Remove registration**; then the new files not
  registered; then the process folder's path and file count. The **Process
  files** group is only its count until opened, and any other group of more
  than eight files shows eight and **N more**. A registration whose
  file is gone stays in the row, marked **File no longer there**, until it is
  removed.
- Stand the registered rows in Figures and claims, Data & code, Literature and
  Variables under one heading per task: the first heading of its result record
  (else the task's first line; **Task removed** when the task is no longer in
  the list), the date of the run that produced the files, and **Open the
  result** once. A file registered from a run's created files is dated by that
  run.
- Register compressed data and tables (`.gz`, `.bz2`, `.xz`, `.zst` after a
  data or table suffix, for example `prices_long.csv.gz`) as the kind they hold.
  Only plain CSV and TSV tables have a preview.
- Link the files a result record names. In its preview, a file path written
  in code style opens that file, and so does a link written from the project
  folder rather than from the record's own folder. The record itself is not
  rewritten.
- Offer the files that earlier runs created and nobody registered, from
  **Output folders** (**Register files from earlier runs…**). Each file comes
  with a suggested kind taken from its folder and name, or **Do not
  register**. Nothing is registered or moved until **Register selected**.
- Ask before a task that has a result is marked not done by clearing its box:
  a new run rewrites the same result record. Marking a task done never asks.
- Open the record from **Open the result** on a registered row in Figures and
  claims, Data & code or Literature. It opened in a page that was hidden, so
  nothing seemed to happen.
- Store each distinct content once in a project's undo backups, as a
  read-only copy shared by the runs that need it, instead of copying the
  project again for every run. A run that is undone releases its backup and
  cannot be undone twice.
- Keep a project's undo backups, files moved away by undo, and run logs within
  5 GB (1 to 100 GB, set under **Space limit** in the AI agent area). Over the
  limit, the oldest run's backup is released first and that run can no longer
  be undone. Files moved away by undo are removed only when you delete them;
  when they alone pass the limit, the panel says that each new run's backup is
  then released as soon as the run ends.
- Show **Space used by runs** in the AI agent area: the sizes of **Undo
  backups**, **Files moved away by undo** and **Run log** against the limit,
  the runs that hold moved-away files with **Delete these files**, and
  **Release all undo backups**. Both ask first. Name the agent program's
  session in the run log as **Session ID**.

### Upgrading

- Upgrade every team member before anyone saves output folders or registers a
  process file. A version from before process files cannot read
  `research/folders.json` once it lists the process-files location, and a
  task's registrations that include a process file make its output views say
  the list cannot be read.
- Undo backups made before this version are converted in the background the
  first time a project's runs are cleaned up or **Space used by runs** is
  opened; the panel says **Tidying undo backups…** meanwhile. Backups of runs
  that were already undone are released.
- Do not return to an earlier version once a project's backups are converted:
  an earlier version would undo a run with files that come back read only.

## 0.3.0

### Research workspace

- Create projects from a name and save location, with an empty research record.
  Importing an existing attempt table is optional.
- Prepare an empty attempt table automatically when an existing project opens
  its first new-attempt form. Preserve existing files and configured tables.
- Write research questions, plans, notes, and result records in Project home.
  Preview Markdown, figures, and tables, and reference project files and attempts.
- Open existing plans, notes, and result records in preview. Enter editing
  explicitly and return to preview after saving; new documents start in editing.
  Keep the current mode and unsaved writing during background refreshes.
- Open existing Markdown files in `research/notes/` and `research/results/`,
  including files named outside the app. List documents by their last change.
- Preserve unsaved writing, detect external edits, and keep saved versions.
  Team submissions include referenced files and the result records linked by tasks.
- Keep optional tasks with an owner, date, completion status, and result link.
  Tasks have no required order and do not gate writing or research attempts.
- Collapse task details individually, opening only the three newest tasks by
  default. Keep manual disclosure choices and unsent replies during refreshes.

### Research routes and interface

- Preview Word (.docx) body text and tables in the file panel. Keep external
  opening for complete Word layout, and explain unsupported formats instead of
  presenting them as an engine error.
- Browse project references by title, author, and year, with a reading pane for
  abstracts. Read BibTeX and references CSV/JSON exports, enrich matching DOIs
  from Zotero, and keep citation checking in its own tab. Fetch missing abstracts
  from Crossref on request when online DOI lookup is enabled; cache the result
  locally and distinguish an unavailable abstract from a failed request.
- Look up missing abstracts in OpenAlex when Crossref has none, checking the
  exact DOI and keeping the abstract's source separate from reference metadata.
  Add a missing-abstract batch action and allow retrying unsuccessful lookups.
- Resize the shared file and detail panel by dragging its left edge. Keep its
  width on this device, support keyboard adjustment, and reset on double-click.
- Combine the route map and grouped attempt list into one Research routes page,
  with a shared detail panel and pending work alongside either view.
- Hide team navigation and identity reminders in single-person projects. Start
  collaboration from the project menu when needed.
- Save ordinary assessment and result edits directly, with undo. New attempts,
  conflicting edits, abandoning a route, and team proposals retain their previews.
- Distinguish written notes from object comments, result records from Figures
  and claims, and research assessments from link judgments in both languages.
- Keep the workspace's own notes and results out of manuscript claim extraction.
- Add Linying Li's name and GitHub profile to About, and adopt the MIT license.

### AI agents

- Set project output folders for code, data, figures, tables, references,
  documents, and variable drafts, reusing existing directories. Give each run
  a fixed copy of those locations without moving files or creating a template tree.
- Accept typed final-file declarations through the completion tool. Validate
  their locations, existence, formats, reference exports, and variable TOML;
  retain the task, run, report, and file fingerprints in a project catalog.
  Show registered products in the relevant views before a rescan, including
  bounded CSV/TSV samples and image previews. Keep missing files out of the
  catalog view and mark changed ones.
- Import reported variable definitions only through a human action, into a new
  card or the next version draft. Keep open drafts and confirmed versions intact;
  never confirm a definition on behalf of the agent. Include the output catalog
  in run undo and link registered files from the result record for team review.
- Assign tasks to a locally installed Codex, Claude Code, DeepSeek Harness, or OpenCode program. Agents
  can write code, run analysis, and finish with a result record linked to the task.
- Select complete model versions from the runner's catalog, or enter a full ID.
  Claude Code offers explicit Sonnet, Opus, Haiku, and Fable versions with
  readable version labels and exact IDs; existing alias-based tasks are kept.
  Preserve the selected ID for task ownership, execution, and continuation.
  Detect the macOS desktop app's bundled Codex CLI as well as saved paths.
- Choose reasoning effort separately for each Claude Code, Codex, or DeepSeek
  Harness model. Offer model-specific levels, retain the runner's default when
  unset, and record the selection for the run and its continuations.
- Run Codex in a workspace-write sandbox with a dedicated Research OS MCP
  server, JSON event logs, and continuation in the recorded session.
- Detect DeepSeek Harness's bundled desktop CLI and run tasks through its
  headless interface. Choose account or API-key authentication explicitly;
  reuse the supported credential store without changing the desktop profile.
  Keep the workspace-write policy, MCP reports, recorded-session replies,
  and undo. Model suggestions use official Harness IDs; custom IDs are accepted.
- Show progress, commands, file changes, questions, and completion reports.
  Answer questions or send completed work back for revision.
- Preview undo actions, choose files to keep, and restore supported changes.
  Include Python bytecode and pytest caches in undo; clean up new empty folders
  while preserving folders and files that existed before or changed afterward.
  Track newly created environment directories and archive them whole when
  unchanged, without scanning pre-existing dependencies.
  Copies are retained for files up to 16 MB in the newest 20 runs; the newest
  200 runs retain their logs on the Mac that ran them.
- Attribute agent-written results and file changes to the agent and the person
  who started it. Team changes remain local until submitted and reviewed.
- Strengthen checks for protected records, existing data, runner settings,
  sensitive paths, and credential-like environment variables. These checks
  are not an operating system sandbox; OpenCode is checked after execution.
- Recover interrupted runs and identify changes that went out of bounds.

### Engine and performance

- Require the engine's session for writes from the app or browser. A window
  opened through a plain server URL remains read-only.
- Reuse unchanged file fingerprints and parsed records, cache verified team
  metadata, and reduce repeated work in result tracing and change history.
- Read agent events incrementally, avoid repeated run listings, and pause
  polling in hidden windows. Cap file previews instead of reading entire files.

### Upgrading

- Close the app, install the current source, and run `researchos app` again.
  Rebuilding updates the native menus and enables the session used for saving.
- Upgrade every team member before using agent tasks: 0.2.0 cannot read the
  `report` links they add to `research/tasks.json`.
- AI task execution requires the optional MCP dependency and a configured
  Claude Code or OpenCode installation. Local-model draft assistance remains
  available separately.
- This version number identifies the source tree. Published tags and downloads
  are listed on the repository's Releases page.

## 0.2.0 — 2026-10-20

### Stata support

- Read `.do` files to link scripts to their data inputs, data outputs and
  exported figures, including resolvable macros and working-folder changes.
- Suggest project folders for globals and create the dependent links after
  a person confirms the folder. Unresolved paths stay visible with a reason.
- Inspect `.dta` row counts, variables, labels and storage types from the
  header, without reading data rows. Track structural changes between versions.
- Connect `.dta` readers and writers across Stata, Python and R pipelines.

Scanning does not execute Stata. `.ado` files are listed as scripts; parsing
their file relationships, interpreting Stata result tables and logs, and
building variable cards from `gen`/`egen` are outside this release's Stata support.

### Local-model assistance

- Generate an attempt's description and result from up to five chosen text
  files using LM Studio or another OpenAI-compatible server.
- Fill empty fields only, identify their source files and leave unsupported
  content empty. Review and edit the draft before saving or submitting it.
- Configure the server address and model in the form. The destination is
  shown before file contents are sent; the default is this Mac.
- Keep verdicts, reasons and approval decisions under the researcher's control.

The model is optional. Reading code does not establish execution or an
observed result; include a text log or results file to draft findings.

### Fixes included

- Accept a model server's root address and add `/v1` automatically.
- Handle LM Studio responses that put complete, schema-valid JSON in
  `reasoning_content` while leaving the final answer empty.
- Restrict draft citations to selected file paths, including Chinese names,
  and reject extra fields and unsupported numbers.

### Installation and updates

The macOS app is built from source on your Mac. Install this version with:

```bash
uv tool install git+https://github.com/LinyingL/research-os@v0.2.0
researchos app
```

For an existing uv installation, close the app first and use:

```bash
uv tool install --force git+https://github.com/LinyingL/research-os@v0.2.0
researchos app
```

The update uses the existing project and machine-local records. It does not
require reinitializing projects or joining teams again.
