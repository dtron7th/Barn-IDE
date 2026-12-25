/* Barn IDE — settings. One catalog drives the Settings editor, settings.json (with
   autocomplete) and every place the app reads a preference. Changes apply live. */
const Settings = (() => {
  const KEY = 'barn.settings';
  const coarse = () => matchMedia('(pointer: coarse)').matches;
  const FONT = "'Cascadia Code', Consolas, 'Fira Code', 'Roboto Mono', 'Droid Sans Mono', monospace";

  /* m: Monaco editor option path · model: applies to text models · secret: stored outside settings.json */
  const S = [
    /* ---------- Text Editor ---------- */
    ['editor.fontSize', 'Text Editor', 'Font', 'number', () => coarse() ? 15 : 14, 'Controls the font size in pixels.', { min: 6, max: 100, m: 'fontSize' }],
    ['editor.fontFamily', 'Text Editor', 'Font', 'string', FONT, 'Controls the font family.', { m: 'fontFamily' }],
    ['editor.fontWeight', 'Text Editor', 'Font', 'enum', 'normal', 'Controls the font weight.', { enum: ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900'], m: 'fontWeight' }],
    ['editor.fontLigatures', 'Text Editor', 'Font', 'boolean', true, 'Enables font ligatures (for example => and !== drawn as one shape) when the font supports them.', { m: 'fontLigatures' }],
    ['editor.lineHeight', 'Text Editor', 'Font', 'number', 0, 'Controls the line height. Use 0 to compute it from the font size; values between 0 and 8 are used as a multiplier of the font size.', { min: 0, max: 150, m: 'lineHeight' }],
    ['editor.letterSpacing', 'Text Editor', 'Font', 'number', 0, 'Controls the letter spacing in pixels.', { min: -5, max: 20, m: 'letterSpacing' }],
    ['editor.tabSize', 'Text Editor', 'Indentation', 'number', 2, 'The number of spaces a tab is equal to. Overridden by the file\'s content when Detect Indentation is on.', { min: 1, max: 16, model: true }],
    ['editor.insertSpaces', 'Text Editor', 'Indentation', 'boolean', true, 'Insert spaces when pressing Tab. Overridden by the file\'s content when Detect Indentation is on.', { model: true }],
    ['editor.detectIndentation', 'Text Editor', 'Indentation', 'boolean', true, 'Controls whether Tab Size and Insert Spaces are detected from the file\'s contents when it opens.', { model: true }],
    ['editor.autoIndent', 'Text Editor', 'Indentation', 'enum', 'full', 'Controls whether the editor adjusts indentation when you type, paste, move or indent lines.', { enum: ['none', 'keep', 'brackets', 'advanced', 'full'], m: 'autoIndent' }],
    ['editor.wordWrap', 'Text Editor', 'Wrapping', 'enum', 'off', 'Controls how lines should wrap.', { enum: ['off', 'on', 'wordWrapColumn', 'bounded'], enumDesc: ['Lines never wrap.', 'Lines wrap at the viewport width.', 'Lines wrap at Word Wrap Column.', 'Lines wrap at the smaller of the viewport and Word Wrap Column.'], m: 'wordWrap' }],
    ['editor.wordWrapColumn', 'Text Editor', 'Wrapping', 'number', 80, 'Controls the wrapping column when Word Wrap is wordWrapColumn or bounded.', { min: 1, max: 1000, m: 'wordWrapColumn' }],
    ['editor.wrappingIndent', 'Text Editor', 'Wrapping', 'enum', 'same', 'Controls the indentation of wrapped lines.', { enum: ['none', 'same', 'indent', 'deepIndent'], m: 'wrappingIndent' }],
    ['editor.cursorStyle', 'Text Editor', 'Cursor', 'enum', 'line', 'Controls the cursor style.', { enum: ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin'], m: 'cursorStyle' }],
    ['editor.cursorBlinking', 'Text Editor', 'Cursor', 'enum', 'blink', 'Controls the cursor animation style.', { enum: ['blink', 'smooth', 'phase', 'expand', 'solid'], m: 'cursorBlinking' }],
    ['editor.cursorSmoothCaretAnimation', 'Text Editor', 'Cursor', 'enum', 'off', 'Controls whether the smooth caret animation is enabled.', { enum: ['off', 'explicit', 'on'], m: 'cursorSmoothCaretAnimation' }],
    ['editor.cursorWidth', 'Text Editor', 'Cursor', 'number', 0, 'Controls the width of the cursor when Cursor Style is line. 0 uses the default.', { min: 0, max: 10, m: 'cursorWidth' }],
    ['editor.cursorSurroundingLines', 'Text Editor', 'Cursor', 'number', 0, 'Controls the minimum number of visible lines above and below the cursor.', { min: 0, max: 50, m: 'cursorSurroundingLines' }],
    ['editor.multiCursorModifier', 'Text Editor', 'Cursor', 'enum', 'alt', 'The modifier key used to add multiple cursors with the mouse.', { enum: ['ctrlCmd', 'alt'], m: 'multiCursorModifier' }],
    ['editor.lineNumbers', 'Text Editor', 'Display', 'enum', 'on', 'Controls the display of line numbers.', { enum: ['off', 'on', 'relative', 'interval'], enumDesc: ['Line numbers are not shown.', 'Line numbers are shown as absolute numbers.', 'Line numbers are shown as distance to the cursor.', 'Line numbers are shown every 10 lines.'], m: 'lineNumbers' }],
    ['editor.rulers', 'Text Editor', 'Display', 'array', [], 'Render vertical rulers after a certain number of characters. Add one number per ruler.', { item: 'number', m: 'rulers' }],
    ['editor.renderWhitespace', 'Text Editor', 'Display', 'enum', 'selection', 'Controls how the editor should render whitespace characters.', { enum: ['none', 'boundary', 'selection', 'trailing', 'all'], m: 'renderWhitespace' }],
    ['editor.renderControlCharacters', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor should render control characters.', { m: 'renderControlCharacters' }],
    ['editor.renderLineHighlight', 'Text Editor', 'Display', 'enum', 'line', 'Controls how the editor should render the current line highlight.', { enum: ['none', 'gutter', 'line', 'all'], m: 'renderLineHighlight' }],
    ['editor.glyphMargin', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor should render the vertical glyph margin.', { m: 'glyphMargin' }],
    ['editor.folding', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor has code folding enabled.', { m: 'folding' }],
    ['editor.showFoldingControls', 'Text Editor', 'Display', 'enum', 'mouseover', 'Controls when the folding controls on the gutter are shown.', { enum: ['always', 'never', 'mouseover'], m: 'showFoldingControls' }],
    ['editor.stickyScroll.enabled', 'Text Editor', 'Display', 'boolean', true, 'Shows the nested current scopes during the scroll at the top of the editor.', { m: 'stickyScroll.enabled' }],
    ['editor.bracketPairColorization.enabled', 'Text Editor', 'Display', 'boolean', true, 'Controls whether bracket pair colorization is enabled.', { m: 'bracketPairColorization.enabled' }],
    ['editor.guides.bracketPairs', 'Text Editor', 'Display', 'boolean', false, 'Controls whether bracket pair guides are enabled.', { m: 'guides.bracketPairs' }],
    ['editor.guides.indentation', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor should render indent guides.', { m: 'guides.indentation' }],
    ['editor.matchBrackets', 'Text Editor', 'Display', 'enum', 'always', 'Highlight matching brackets.', { enum: ['always', 'near', 'never'], m: 'matchBrackets' }],
    ['editor.occurrencesHighlight', 'Text Editor', 'Display', 'enum', 'singleFile', 'Controls whether the editor highlights semantic symbol occurrences.', { enum: ['off', 'singleFile', 'multiFile'], m: 'occurrencesHighlight' }],
    ['editor.selectionHighlight', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor highlights matches similar to the selection.', { m: 'selectionHighlight' }],
    ['editor.colorDecorators', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor renders inline color swatches and the color picker.', { m: 'colorDecorators' }],
    ['editor.links', 'Text Editor', 'Display', 'boolean', true, 'Controls whether the editor detects links and makes them clickable.', { m: 'links' }],
    ['editor.unicodeHighlight.ambiguousCharacters', 'Text Editor', 'Display', 'boolean', true, 'Highlights characters that can be confused with basic ASCII characters.', { m: 'unicodeHighlight.ambiguousCharacters' }],
    ['editor.padding.top', 'Text Editor', 'Display', 'number', 6, 'Space in pixels between the top edge of the editor and the first line.', { min: 0, max: 100, m: 'padding.top' }],
    ['editor.minimap.enabled', 'Text Editor', 'Minimap', 'boolean', () => !coarse(), 'Controls whether the minimap is shown.', { m: 'minimap.enabled' }],
    ['editor.minimap.side', 'Text Editor', 'Minimap', 'enum', 'right', 'Controls the side where to render the minimap.', { enum: ['left', 'right'], m: 'minimap.side' }],
    ['editor.minimap.size', 'Text Editor', 'Minimap', 'enum', 'proportional', 'Controls the size of the minimap.', { enum: ['proportional', 'fill', 'fit'], m: 'minimap.size' }],
    ['editor.minimap.renderCharacters', 'Text Editor', 'Minimap', 'boolean', true, 'Render the actual characters on a line as opposed to color blocks.', { m: 'minimap.renderCharacters' }],
    ['editor.minimap.showSlider', 'Text Editor', 'Minimap', 'enum', 'mouseover', 'Controls when the minimap slider is shown.', { enum: ['always', 'mouseover'], m: 'minimap.showSlider' }],
    ['editor.smoothScrolling', 'Text Editor', 'Scrolling', 'boolean', false, 'Controls whether the editor will scroll using an animation.', { m: 'smoothScrolling' }],
    ['editor.scrollBeyondLastLine', 'Text Editor', 'Scrolling', 'boolean', true, 'Controls whether the editor will scroll beyond the last line.', { m: 'scrollBeyondLastLine' }],
    ['editor.mouseWheelZoom', 'Text Editor', 'Scrolling', 'boolean', false, 'Zoom the font of the editor when using Ctrl + mouse wheel or pinch.', { m: 'mouseWheelZoom' }],
    ['editor.scrollbar.verticalScrollbarSize', 'Text Editor', 'Scrolling', 'number', () => coarse() ? 16 : 14, 'The width of the vertical scrollbar.', { min: 4, max: 40, m: 'scrollbar.verticalScrollbarSize' }],
    ['editor.scrollbar.horizontalScrollbarSize', 'Text Editor', 'Scrolling', 'number', () => coarse() ? 16 : 12, 'The height of the horizontal scrollbar.', { min: 4, max: 40, m: 'scrollbar.horizontalScrollbarSize' }],
    ['editor.quickSuggestions', 'Text Editor', 'Suggestions', 'boolean', true, 'Controls whether suggestions should automatically show up while typing.', { m: 'quickSuggestions' }],
    ['editor.quickSuggestionsDelay', 'Text Editor', 'Suggestions', 'number', 10, 'Controls the delay in milliseconds after which quick suggestions will show up.', { min: 0, max: 5000, m: 'quickSuggestionsDelay' }],
    ['editor.suggestOnTriggerCharacters', 'Text Editor', 'Suggestions', 'boolean', true, 'Controls whether suggestions should automatically show up when typing trigger characters.', { m: 'suggestOnTriggerCharacters' }],
    ['editor.acceptSuggestionOnEnter', 'Text Editor', 'Suggestions', 'enum', 'on', 'Controls whether suggestions should be accepted on Enter, in addition to Tab.', { enum: ['on', 'smart', 'off'], m: 'acceptSuggestionOnEnter' }],
    ['editor.tabCompletion', 'Text Editor', 'Suggestions', 'enum', 'off', 'Enables tab completions.', { enum: ['on', 'off', 'onlySnippets'], m: 'tabCompletion' }],
    ['editor.wordBasedSuggestions', 'Text Editor', 'Suggestions', 'enum', 'matchingDocuments', 'Controls whether completions should be computed based on words in the document.', { enum: ['off', 'currentDocument', 'matchingDocuments', 'allDocuments'], m: 'wordBasedSuggestions' }],
    ['editor.snippetSuggestions', 'Text Editor', 'Suggestions', 'enum', 'inline', 'Controls whether snippets are shown with other suggestions and how they are sorted.', { enum: ['top', 'bottom', 'inline', 'none'], m: 'snippetSuggestions' }],
    ['editor.parameterHints.enabled', 'Text Editor', 'Suggestions', 'boolean', true, 'Enables a pop-up that shows parameter documentation as you type.', { m: 'parameterHints.enabled' }],
    ['editor.hover.enabled', 'Text Editor', 'Suggestions', 'boolean', true, 'Controls whether the hover is shown.', { m: 'hover.enabled' }],
    ['editor.inlayHints.enabled', 'Text Editor', 'Suggestions', 'enum', 'on', 'Enables the inlay hints in the editor.', { enum: ['on', 'onUnlessPressed', 'offUnlessPressed', 'off'], m: 'inlayHints.enabled' }],
    ['editor.autoClosingBrackets', 'Text Editor', 'Editing', 'enum', 'languageDefined', 'Controls whether the editor should automatically close brackets after you add an opening bracket.', { enum: ['always', 'languageDefined', 'beforeWhitespace', 'never'], m: 'autoClosingBrackets' }],
    ['editor.autoClosingQuotes', 'Text Editor', 'Editing', 'enum', 'languageDefined', 'Controls whether the editor should automatically close quotes after you add an opening quote.', { enum: ['always', 'languageDefined', 'beforeWhitespace', 'never'], m: 'autoClosingQuotes' }],
    ['editor.autoSurround', 'Text Editor', 'Editing', 'enum', 'languageDefined', 'Controls whether the editor should automatically surround selections when typing quotes or brackets.', { enum: ['languageDefined', 'quotes', 'brackets', 'never'], m: 'autoSurround' }],
    ['editor.linkedEditing', 'Text Editor', 'Editing', 'boolean', false, 'Renames matching HTML tags together as you type.', { m: 'linkedEditing' }],
    ['editor.dragAndDrop', 'Text Editor', 'Editing', 'boolean', true, 'Controls whether the editor allows moving selections via drag and drop.', { m: 'dragAndDrop' }],
    ['editor.emptySelectionClipboard', 'Text Editor', 'Editing', 'boolean', true, 'Copying without a selection copies the current line.', { m: 'emptySelectionClipboard' }],
    ['editor.copyWithSyntaxHighlighting', 'Text Editor', 'Editing', 'boolean', true, 'Controls whether syntax highlighting should be copied into the clipboard.', { m: 'copyWithSyntaxHighlighting' }],
    ['editor.formatOnPaste', 'Text Editor', 'Formatting', 'boolean', false, 'Format pasted content (when the language has a formatter).', { m: 'formatOnPaste' }],
    ['editor.formatOnType', 'Text Editor', 'Formatting', 'boolean', false, 'Format the line after typing (when the language has a formatter).', { m: 'formatOnType' }],
    ['editor.formatOnSave', 'Text Editor', 'Formatting', 'boolean', false, 'Format a file when you save it (Ctrl+S).', {}],
    ['editor.find.seedSearchStringFromSelection', 'Text Editor', 'Find', 'enum', 'always', 'Controls whether the search string in the Find widget is seeded from the editor selection.', { enum: ['never', 'always', 'selection'], m: 'find.seedSearchStringFromSelection' }],
    ['editor.find.autoFindInSelection', 'Text Editor', 'Find', 'enum', 'never', 'Controls when Find in Selection turns on automatically.', { enum: ['never', 'always', 'multiline'], m: 'find.autoFindInSelection' }],
    ['editor.accessibilitySupport', 'Text Editor', 'Accessibility', 'enum', 'auto', 'Controls whether the editor runs in a mode optimized for screen readers.', { enum: ['auto', 'on', 'off'], m: 'accessibilitySupport' }],
    ['diffEditor.renderSideBySide', 'Text Editor', 'Diff Editor', 'boolean', true, 'Show the diff side by side (on wide screens) instead of inline.', {}],
    ['diffEditor.ignoreTrimWhitespace', 'Text Editor', 'Diff Editor', 'boolean', true, 'Ignore leading and trailing whitespace changes in the diff.', {}],

    /* ---------- Workbench ---------- */
    ['workbench.colorTheme', 'Workbench', 'Appearance', 'enum', 'Barn Dark', 'Specifies the color theme used in the workbench and editor.', { enum: ['Barn Dark', 'Barn Light', 'Barn Midnight', 'High Contrast Dark', 'High Contrast Light'] }],
    ['workbench.iconTheme', 'Workbench', 'Appearance', 'enum', '', 'File icons used in the Explorer and tabs. Install an icon theme from Extensions to get more.', { enum: [''], enumDesc: ['Barn IDE icons'] }],
    ['window.uiScale', 'Workbench', 'Appearance', 'number', 100, 'Scales the whole Barn IDE interface in percent: menus, side bar, tabs, panels, the agent and dialogs. 100 is normal size; try 80 to fit more on screen or 125 for bigger buttons. Editor: Font Size still sets the code text on top of this.', { min: 50, max: 200 }],
    ['workbench.sideBar.location', 'Workbench', 'Appearance', 'enum', 'left', 'Controls the location of the primary side bar and activity bar. The agent panel moves to the other side.', { enum: ['left', 'right'] }],
    ['workbench.activityBar.location', 'Workbench', 'Appearance', 'enum', 'default', 'Controls the visibility of the activity bar.', { enum: ['default', 'hidden'] }],
    ['workbench.statusBar.visible', 'Workbench', 'Appearance', 'boolean', true, 'Controls the visibility of the status bar at the bottom of the workbench.', {}],
    ['workbench.reduceMotion', 'Workbench', 'Appearance', 'enum', 'auto', 'Controls whether the workbench should render with fewer animations.', { enum: ['on', 'off', 'auto'], enumDesc: ['Always render with reduced motion.', 'Do not render with reduced motion.', 'Follow the operating system setting.'] }],
    ['workbench.editor.showTabs', 'Workbench', 'Editor Management', 'enum', 'multiple', 'Controls whether opened editors show as tabs.', { enum: ['multiple', 'single', 'none'], enumDesc: ['Each editor is shown as a tab.', 'Only the active editor is shown as a tab.', 'The tab bar is hidden.'] }],
    ['workbench.editor.wrapTabs', 'Workbench', 'Editor Management', 'boolean', false, 'Wrap tabs onto more rows instead of scrolling when they don\'t fit.', {}],
    ['workbench.editor.tabActionCloseVisibility', 'Workbench', 'Editor Management', 'boolean', true, 'Show the close button on editor tabs.', {}],
    ['workbench.startupEditor', 'Workbench', 'Editor Management', 'enum', 'welcomePage', 'Controls which editor is shown when a project opens with no files open.', { enum: ['none', 'welcomePage', 'readme'], enumDesc: ['Start with an empty editor area.', 'Open the Welcome page.', 'Open the README if the project has one, otherwise the Welcome page.'] }],
    ['breadcrumbs.enabled', 'Workbench', 'Breadcrumbs', 'boolean', true, 'Enable or disable the breadcrumbs above the editor.', {}],
    ['workbench.tree.indent', 'Workbench', 'Tree', 'number', 14, 'Controls tree indentation in pixels.', { min: 4, max: 40 }],
    ['workbench.tree.renderIndentGuides', 'Workbench', 'Tree', 'enum', 'onHover', 'Controls whether the tree should render indent guides.', { enum: ['none', 'onHover', 'always'] }],

    /* ---------- Files ---------- */
    ['files.autoSave', 'Files', '', 'enum', 'afterDelay', 'Controls auto save of editors that have unsaved changes.', { enum: ['off', 'afterDelay', 'onFocusChange', 'onWindowChange'], enumDesc: ['Never save automatically — press Ctrl+S.', 'Save after the delay set in Auto Save Delay.', 'Save when the editor loses focus.', 'Save when the app goes to the background.'] }],
    ['files.autoSaveDelay', 'Files', '', 'number', 1000, 'Delay in milliseconds after which an editor with unsaved changes is saved, when Auto Save is afterDelay.', { min: 100, max: 60000 }],
    ['files.trimTrailingWhitespace', 'Files', '', 'boolean', false, 'Trim trailing whitespace when saving a file.', {}],
    ['files.insertFinalNewline', 'Files', '', 'boolean', false, 'Insert a final newline at the end of the file when saving it.', {}],
    ['files.trimFinalNewlines', 'Files', '', 'boolean', false, 'Trim all new lines after the final new line at the end of the file when saving it.', {}],
    ['files.exclude', 'Files', '', 'array', ['**/.git', '**/.DS_Store', '**/Thumbs.db'], 'Glob patterns for files and folders to hide from the Explorer, Go to File and Search.', { item: 'string' }],

    /* ---------- Explorer ---------- */
    ['explorer.confirmDelete', 'Explorer', '', 'boolean', true, 'Controls whether the Explorer asks for confirmation when deleting a file.', {}],
    ['explorer.sortOrder', 'Explorer', '', 'enum', 'default', 'Controls the sorting order of files and folders in the Explorer.', { enum: ['default', 'mixed', 'filesFirst', 'type'], enumDesc: ['Folders first, then files, by name.', 'Files and folders mixed, by name.', 'Files first, then folders.', 'Folders first, then files grouped by extension.'] }],
    ['explorer.autoReveal', 'Explorer', '', 'boolean', true, 'Controls whether the Explorer reveals and selects files when they are opened.', {}],
    ['explorer.decorations.colors', 'Explorer', '', 'boolean', true, 'Controls whether file decorations (modified, untracked) use colors.', {}],
    ['explorer.decorations.badges', 'Explorer', '', 'boolean', true, 'Controls whether file decorations use badges (M, U).', {}],

    /* ---------- Search ---------- */
    ['search.exclude', 'Search', '', 'array', ['**/node_modules', '**/bower_components', '**/*.min.js'], 'Glob patterns for files and folders to exclude from full-text search, in addition to Files: Exclude.', { item: 'string' }],
    ['search.smartCase', 'Search', '', 'boolean', false, 'Search case-insensitively if the pattern is all lowercase, otherwise case-sensitively.', {}],
    ['search.maxResults', 'Search', '', 'number', 2000, 'Controls the maximum number of search results.', { min: 10, max: 20000 }],

    /* ---------- Terminal ---------- */
    ['terminal.integrated.fontSize', 'Terminal', '', 'number', 13, 'Controls the font size in pixels of the terminal and console.', { min: 6, max: 60 }],
    ['terminal.integrated.fontFamily', 'Terminal', '', 'string', '', 'Controls the font family of the terminal. Empty uses Editor: Font Family.', {}],
    ['terminal.integrated.lineHeight', 'Terminal', '', 'number', 1.5, 'Controls the line height of the terminal, as a multiple of the font size.', { min: 1, max: 3 }],

    /* ---------- Live Preview ---------- */
    ['livePreview.goLive', 'Live Preview', '', 'enum', 'beside', 'Where Go Live opens your page (Android app).', { enum: ['beside', 'chrome', 'barn'], enumDesc: ['Chrome, next to Barn IDE in split screen', 'Chrome, full screen', 'Barn IDE\'s own Live Preview'] }],
    ['livePreview.autoRefresh', 'Live Preview', '', 'boolean', true, 'Reload the preview automatically when a file is saved (including auto save).', {}],
    ['livePreview.refreshDelay', 'Live Preview', '', 'number', 700, 'Delay in milliseconds before the preview reloads after a save.', { min: 0, max: 10000 }],
    ['livePreview.defaultDevice', 'Live Preview', '', 'enum', 'fit', 'Screen width the preview opens with.', { enum: ['fit', 'phone', 'tablet', 'desktop'] }],

    /* ---------- Git ---------- */
    ['git.cloneBinaries', 'Git', '', 'boolean', true, 'Download images and other binary files when cloning a repository.', {}],
    ['git.maxFileSize', 'Git', '', 'number', 1.5, 'Largest file (in MB) downloaded when cloning. Bigger files download when you open them.', { min: 0.1, max: 50 }],
    ['git.confirmPush', 'Git', '', 'boolean', false, 'Ask for confirmation before Commit & Push.', {}],

    /* ---------- Barn Agent ---------- */
    ['barnAgent.billing', 'Barn Agent', '', 'enum', 'auto', 'Who pays for Barn Agent: Barn credits (bought in the app) or your own Anthropic API key.', { enum: ['auto', 'credits', 'ownKey'], enumDesc: ['Use your own key when you have added one, otherwise Barn credits.', 'Always use Barn credits.', 'Always use your own Anthropic API key.'] }],
    ['graph.snapToGrid', 'Graph', '', 'boolean', true, 'Snap blocks to the grid when you move them in the Code Graph.', {}],
    ['graph.gridSize', 'Graph', '', 'number', 16, 'Size of the Code Graph grid in pixels.', { min: 4, max: 128 }],
    ['graph.showCode', 'Graph', '', 'boolean', true, 'Show a short code preview inside plain statement blocks.', {}],
    ['barnAgent.usage.hourlyLimit', 'Barn Agent', 'Usage', 'number', 0, 'Most Barn Agent usage allowed in any 60 minutes, in credits (1 credit = 1¢; with your own key this is the estimated cost in cents). The agent waits when it is reached. 0 means no limit.', { min: 0, max: 100000 }],
    ['barnAgent.usage.weeklyLimit', 'Barn Agent', 'Usage', 'number', 0, 'Most Barn Agent usage allowed in one week, in credits (1 credit = 1¢). The agent waits until the week resets. 0 means no limit.', { min: 0, max: 1000000 }],
    ['barnAgent.usage.weekStartsOn', 'Barn Agent', 'Usage', 'enum', 'monday', 'The day your usage week starts and the weekly limit resets (at midnight).', { enum: ['monday', 'sunday'] }],
    ['barnAgent.usage.lowCreditsWarning', 'Barn Agent', 'Usage', 'number', 20, 'Warn when your Barn credits drop to this many or fewer. 0 turns the warning off.', { min: 0, max: 100000 }],
    ['barnAgent.defaultMode', 'Barn Agent', '', 'enum', 'normal', 'Mode new agent sessions start in.', { enum: ['normal', 'ultra'], enumDesc: ['Faster and cheaper (Normal model).', 'Strongest model, longer answers (Ultra model).'] }],
    ['barnAgent.normalModel', 'Barn Agent', '', 'string', 'claude-sonnet-5-5', 'Anthropic model used in Normal mode.', {}],
    ['barnAgent.ultraModel', 'Barn Agent', '', 'string', 'claude-opus-5-5', 'Anthropic model used in Ultra mode.', {}],
    ['barnAgent.maxSteps', 'Barn Agent', '', 'number', 40, 'Maximum tool steps the agent takes for one request.', { min: 1, max: 200 }],
    ['barnAgent.includeOpenFile', 'Barn Agent', '', 'boolean', true, 'Tell the agent which file is open and what text is selected.', {}],

    /* ---------- Accounts ---------- */
    ['github.token', 'Accounts', '', 'secret', '', 'GitHub personal access token. Needed to push and for private repos. Create a fine-grained token with Contents: Read and write. Stored only on this device, never in settings.json.', { legacy: 'barn.ghToken', action: 'testGitHub' }],
    ['anthropic.apiKey', 'Accounts', '', 'secret', '', 'Anthropic API key for Barn Agent (billed to your Anthropic account). Stored only on this device, never in settings.json.', { legacy: 'barn.anthropicKey' }],

    /* ---------- Update ---------- */
    ['update.mode', 'Update', '', 'enum', 'start', 'Controls when Barn IDE looks for a new version. The Google Play app updates through Google Play; other copies update from the GitHub releases of dtron7th/Barn-IDE.', { enum: ['start', 'manual', 'none'], enumDesc: ['Check every time Barn IDE starts, and show the update window when there is a new version.', 'Only check when you choose Help › Check for Updates.', 'Never check.'] }],
    ['update.showReleaseNotes', 'Update', '', 'boolean', true, 'Show what\'s new in the update window.', {}],

    /* ---------- Touch & Tablet ---------- */
    ['barn.touchLayout', 'Touch & Tablet', '', 'enum', 'auto', 'Bigger buttons and rows for fingers.', { enum: ['auto', 'on', 'off'], enumDesc: ['On when the screen is a touch screen.', 'Always use the touch layout.', 'Never use the touch layout.'] }],
    ['barn.extraKeys', 'Touch & Tablet', '', 'boolean', true, 'Show the extra keys row ({ } < > ; Tab arrows) above the on-screen keyboard.', {}],
    ['barn.extraKeysList', 'Touch & Tablet', '', 'string', '⇥ { } ( ) [ ] < > / = " \' ` ; : . , ! & | + - * _ $ # ← ↓ ↑ → ↶ ↷', 'Keys on the extra keys row, separated by spaces. ⇥ is Tab, arrows move the cursor, ↶ ↷ are undo and redo.', {}]
  ].map(([id, cat, sub, type, def, desc, o]) => ({ id, cat, sub, type, def, desc, ...o }));

  const BY = Object.fromEntries(S.map(s => [s.id, s]));
  const COMMON = ['window.uiScale', 'editor.fontSize', 'files.autoSave', 'workbench.colorTheme', 'editor.tabSize', 'editor.wordWrap', 'editor.minimap.enabled', 'editor.lineNumbers',
    'editor.renderWhitespace', 'editor.cursorStyle', 'editor.fontFamily', 'files.exclude', 'barn.touchLayout', 'livePreview.autoRefresh'];
  const CATS = ['Text Editor', 'Workbench', 'Files', 'Explorer', 'Search', 'Terminal', 'Live Preview', 'Git', 'Barn Agent', 'Graph', 'Accounts', 'Update', 'Touch & Tablet', 'Extensions'];

  let user = {};
  const listeners = [];
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null || v === '' ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

  function load() {
    try { user = JSON.parse(ls.get(KEY) || 'null'); } catch { user = null; }
    if (!user || typeof user !== 'object') { user = {}; migrate(); save(); }
  }
  /* Bring over choices made in the first version's settings dialog */
  function migrate() {
    const o = k => ls.get('barn.' + k);
    if (o('fontSize')) user['editor.fontSize'] = +o('fontSize');
    if (o('tabSize')) user['editor.tabSize'] = +o('tabSize');
    if (o('wrap') === 'on') user['editor.wordWrap'] = 'on';
    if (o('minimap')) user['editor.minimap.enabled'] = o('minimap') === 'on';
    if (o('autoSave') === 'off') user['files.autoSave'] = 'off';
    if (o('theme') === 'light') user['workbench.colorTheme'] = 'Barn Light';
    if (o('touch') && o('touch') !== 'auto') user['barn.touchLayout'] = o('touch');
    if (o('extraKeys') === 'off') user['barn.extraKeys'] = false;
    if (o('modelNormal')) user['barnAgent.normalModel'] = o('modelNormal');
    if (o('modelUltra')) user['barnAgent.ultraModel'] = o('modelUltra');
  }
  function save() { ls.set(KEY, JSON.stringify(user)); }

  const defOf = s => typeof s.def === 'function' ? s.def() : s.def;
  function get(id) {
    const s = BY[id];
    if (!s) return user[id];
    if (s.type === 'secret') return ls.get(s.legacy) || '';
    return id in user ? user[id] : defOf(s);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function coerce(s, v) {
    if (s.type === 'number') { v = Number(v); if (!isFinite(v)) return { err: 'Value must be a number.' }; if (s.min != null && v < s.min) return { err: `Value must be greater than or equal to ${s.min}.` }; if (s.max != null && v > s.max) return { err: `Value must be less than or equal to ${s.max}.` }; return { v }; }
    if (s.type === 'boolean') return { v: v === true || v === 'true' };
    if (s.type === 'enum') { v = String(v); return s.enum.includes(v) ? { v } : { err: 'Value is not an accepted value. Valid values: ' + s.enum.join(', ') }; }
    if (s.type === 'array') { if (!Array.isArray(v)) return { err: 'Value must be a list.' }; return { v: s.item === 'number' ? v.map(Number).filter(isFinite) : v.map(String).filter(Boolean) }; }
    return { v: String(v ?? '') };
  }
  function set(id, v) {
    const s = BY[id];
    if (!s) return { err: 'Unknown setting ' + id };
    if (s.type === 'secret') { ls.set(s.legacy, String(v || '').trim()); emit([id]); return { v }; }
    const c = coerce(s, v);
    if (c.err) return c;
    if (same(c.v, defOf(s))) delete user[id]; else user[id] = c.v;
    save(); emit([id]);
    return c;
  }
  function reset(id) { const s = BY[id]; if (!s) return; if (s.type === 'secret') ls.set(s.legacy, null); else delete user[id]; save(); emit([id]); }
  /* settings that come from extensions */
  function addExtension(list) { for (const s of list) if (!BY[s.id]) { S.push(s); BY[s.id] = s; if (s.id in user) { const c = coerce(s, user[s.id]); if (c.err) delete user[s.id]; } } }
  function removeExtension(ext) { for (let i = S.length; i--;) if (S[i].ext === ext) { delete BY[S[i].id]; S.splice(i, 1); } }
  function setRaw(id, v) { if (BY[id]) return set(id, v); user[id] = v; save(); emit([id]); }
  function unset(id) { if (BY[id]?.type === 'secret') return; delete user[id]; save(); emit([id]); }
  const modified = id => { const s = BY[id]; return s?.type === 'secret' ? !!get(id) : id in user; };
  function emit(ids) { listeners.forEach(f => { try { f(ids); } catch (e) { console.error(e); } }); }
  const on = f => listeners.push(f);

  /* ---------- settings.json ---------- */
  function json() {
    const o = {};
    Object.keys(user).sort().forEach(k => o[k] = user[k]);
    return JSON.stringify(o, null, 2) + '\n';
  }
  /* JSON with comments and trailing commas, like VS Code's settings.json */
  function parseJsonc(src) {
    let out = '', i = 0, inStr = false;
    while (i < src.length) {
      const c = src[i], n = src[i + 1];
      if (inStr) { out += c; if (c === '\\') { out += n ?? ''; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
      if (c === '"') { inStr = true; out += c; i++; continue; }
      if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
      out += c; i++;
    }
    out = out.replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(out.trim() || '{}');
  }
  /* Replace all settings from settings.json; returns a list of problems */
  function replace(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return ['settings.json must contain one object { }'];
    const next = {}, errs = [];
    for (const [k, v] of Object.entries(obj)) {
      const s = BY[k];
      if (!s) { next[k] = v; continue; }
      if (s.type === 'secret') { errs.push(`${k}: keys can't live in settings.json — set it in the Settings editor`); continue; }
      const c = coerce(s, v);
      if (c.err) errs.push(`${k}: ${c.err}`); else if (!same(c.v, defOf(s))) next[k] = c.v;
    }
    const changed = [...new Set([...Object.keys(user), ...Object.keys(next)])].filter(k => !same(user[k], next[k]));
    user = next; save();
    if (changed.length) emit(changed);
    return errs;
  }
  function schema() {
    const props = {};
    for (const s of S) {
      if (s.type === 'secret') continue;
      const p = { description: s.desc, default: defOf(s) };
      if (s.type === 'enum') { p.type = 'string'; p.enum = s.enum; if (s.enumDesc) p.enumDescriptions = s.enumDesc; }
      else if (s.type === 'array') { p.type = 'array'; p.items = { type: s.item || 'string' }; }
      else { p.type = s.type; if (s.min != null) p.minimum = s.min; if (s.max != null) p.maximum = s.max; }
      props[s.id] = p;
    }
    return { type: 'object', properties: props, additionalProperties: true };
  }

  /* Monaco options built from every editor.* setting */
  function editorOptions() {
    const o = {};
    for (const s of S) {
      if (!s.m) continue;
      const parts = s.m.split('.'); let t = o;
      parts.slice(0, -1).forEach(k => t = t[k] ||= {});
      t[parts.at(-1)] = get(s.id);
    }
    return o;
  }

  /* ---------- helpers ---------- */
  function globRe(g) {
    let r = '';
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { r += '(?:.*/)?'; i += 2; } else { r += '.*'; i++; } }
      else if (c === '*') r += '[^/]*';
      else if (c === '?') r += '[^/]';
      else if (c === '{') { const j = g.indexOf('}', i); if (j > i) { r += '(?:' + g.slice(i + 1, j).split(',').map(x => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')'; i = j; } else r += '\\{'; }
      else r += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + r.replace(/^\//, '') + '$');
  }
  const cache = new Map();
  function excluded(path, ids) {
    const pats = ids.flatMap(id => get(id) || []);
    if (!pats.length) return false;
    const key = pats.join('\u0000');
    if (!cache.has(key)) cache.set(key, pats.map(globRe));
    const res = cache.get(key);
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) { const p = parts.slice(0, i).join('/'); if (res.some(r => r.test(p))) return true; }
    return false;
  }

  function title(id) {
    const segs = id.split('.');
    const word = s => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).replace(/^Ui\b/, 'UI');
    const skip = { integrated: 1, barn: 1 };
    const head = segs.slice(0, -1).filter(x => !skip[x]).map(word);
    return { group: head.join(' › '), name: word(segs.at(-1)) };
  }

  load();
  return { all: S, by: BY, cats: CATS, common: COMMON, get, set, reset, setRaw, unset, addExtension, removeExtension, modified, on, json, parseJsonc, replace, schema, editorOptions, excluded, title, defOf, coarse };
})();
