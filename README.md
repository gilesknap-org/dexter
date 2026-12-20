# Dexter

Dexter is an experimental open-source voice controller for hands-free development
with T3 Code, Chrome and GNOME on Linux.

**Status** — First prototype. Live Chrome integration still needs testing.

## Try the prototype

Use Linux with PipeWire, uv, Chrome, Vimium and write access to /dev/uinput.
Run these commands from the checkout.

```sh
uv sync --locked
uv run dexter download
uv run dexter install
```

Download fetches checksum-pinned Parakeet and Silero models into
~/.cache/dexter. Install registers the `org.gilesknap.dexter` Chrome native
host for the checkout path. Repeat the install step if you move the checkout.
In chrome://extensions enable Developer mode and Load unpacked, select the
chrome directory, then pin Dexter. The extension requests HTTP and HTTPS page
access to support scrolling and Vimium. The T3 integration currently targets
http://127.0.0.1:3773 and the English T3 interface.

After changes to the Chrome extension, open chrome://extensions with Developer
mode enabled and click the circular reload arrow on the Dexter card. Return to
your T3 tab and start Dexter again. Hover over the badge to check the running
version. The toolbar icon alone only restarts the Python listener.

Click the extension once to start. The `...` badge means the model is loading.
Wait for ZZ before speaking. Clicking again turns the microphone off.
ZZ waits for “Hey Dexter” or “Dexter” alone. MAN and AUT accept speech,
and ? indicates a problem (hover for details). You can also say “Hey Dexter, scroll up” in one breath. Pause after each command. A custom wake phrase disables the single-word fallback.
“Dexter, go to sleep” suspends routing. Click again to release the microphone.
While asleep, speech is still transcribed locally to detect the wake phrase.
The CPU runs both models. No model service or API key is needed.

- Say “next thread”, “previous thread”, “toggle diff”, “scroll down” or
  “scroll up”. Switch with “next tab” or “previous tab”.
- Say “Tab”, “press Tab” or “hit Tab” by itself to press the Tab key once.
  In the focused T3 composer this accepts an available completion. Say “send it”
  to submit it, or with auto send enabled, pause for two seconds. If Tab
  changes a draft awaiting Qwen approval, Dexter holds the result for
  review. Say “send it” to submit that draft. If Tab
  moves focus or leaves the text unchanged, it starts no countdown.
  “Next tab” still switches browser tabs.
- Say “show links”, then “click Delta Foxtrot” for DF within 15 seconds.
  “Cancel” dismisses hints. Keep Chrome focused during virtual key input.
- Say “open palette” in T3, pause until the search field has focus, then
  say “open issues”. “Please open the palette” and a transcription of
  “open pallet” also work. Say “select that” to accept the highlighted result.
  Use “arrow down” or “arrow up” to change the highlight first.
- In the Issues search box, dictate a query, then say “apply search”.
  Say “Tab” until the desired GitHub issue row has keyboard focus, then
  “select that” or “go with this issue”. These phrases all act on the
  focused T3 control. They never send the chat draft.
- Ordinary dictation goes into the focused text field on any regular HTTP or
  HTTPS page, including search boxes, textareas and rich-text editors.
  It inserts at the caret or replaces selected text without starting auto send.
  The page receives that text immediately. Check focus before speaking.
  Password fields, terminal helpers and cross-origin frames are excluded.
  Send and discard are blocked while another text field has focus.
- Otherwise, speech appends to the T3 composer, including text you typed yourself.
  Send and discard then apply to the entire combined prompt.
  Wait until the text appears, review it, then say “send it” by itself.
  “Send now”, “hit enter”, “press enter”, “send prompt” and “send the prompt” also work
  as separate utterances. Explicit send uses the current nonempty, focused
  T3 draft. Editing cancels pending sends. Say “Discard draft”,
  “Clear draft” or “Cancel draft” to clear it.
  For keyboard edits, say “Confirm discard” within ten seconds or “Cancel”
  to keep them. “Cancel” dismisses the current interaction first. Otherwise
  it acts like “Discard draft”. “Wait” always keeps the draft.

### T3 composer suggestions

Say each command separately while Dexter is awake. Dexter appends the query
and lets T3 search the workspace and rank matches.

| Say | Query |
| --- | --- |
| “At file router” | `@router` |
| “At file src forward slash test underscore router dot pie” | `@src/test_router.py` |
| “Skill PR super cycle” | `$pr-super-cycle` for Codex or `/pr-super-cycle` for Claude |
| “Dollar skill PR super cycle” or “slash skill PR super cycle” | `$pr-super-cycle` or `/pr-super-cycle` regardless of model |
| “Slash plan” | `/plan` |

“Dot py” also works. Dexter infers the provider from the composer model label.
Use an explicit prefix if Dexter cannot identify the model.

“At file” and “Slash” open suggestions without a search term. Say “router
dot pie” or “Filter router dot pie” to replace a file query. Say “Clear”
to keep the prefix and remove the filter. These commands still work when
there are no matches. Use “Filter clear” to search for the word “clear”.
With suggestions open and the composer focused, say “next” or “previous”
(or “down” or “up”), then “choose” or “hit Tab” to accept the highlighted match.
“Two” or “Choose two” selects the second result directly. “Cancel” closes the menu.
For a voice search it also restores the draft from before the search.
Outside the menu, “next”, “previous” and “choose two” insert text without
starting an automatic send. Say “send it” to submit. “Next thread” still switches threads.

Opening, navigating and selecting suggestions never starts a send countdown.
Say “send it” to submit the resulting draft, or continue dictating after the
menu closes to resume the usual automatic sending rules. When a voice
search ends, the next completion check can use earlier spoken context.
Picking a suggestion or cancelling a search never restores a pending send.

### Toolbar badges

Hover over the Dexter icon for the full status.

| Badge | Meaning |
| --- | --- |
| `...` | Starting the microphone and model |
| `ZZ` | Waiting for the wake phrase |
| `MAN` | Listening with manual sending |
| `AUT` | Listening with automatic sending |
| `2s` | Waiting for two seconds of silence before sending |
| `CFM` | Say Confirm or Cancel within ten seconds |
| `BLK` | Shortcut blocked for safety |
| `BSY` | Waiting for T3 to finish |
| `HLD` | Review this draft and say “Send it”. Global mode is unchanged. |
| `TAB` | Switch to a supported web page |
| `?` | Hover within 5.5 seconds for the error message |
| `SAY` | Say “Send it” or “Send prompt” |
| `PCK` | Say a number or click a thread within 30 seconds |
| `…` | Continuing dictation. Say “Wait” to cancel. |
| `T3` | See the answer in T3 |
| `OFF` | Listener disconnected |

### Spoken keyboard

Say one shortcut at a time, optionally starting with “press” or “hit”.
Combine Control, Alt and Shift with a letter, digit, F1–F12 or named key.
Examples include “Control C”, “Alt X”, “Control Shift P” and “Shift Tab”.
Say “Space”, “Escape”, “Backspace”, “Arrow down”, “Page up” or “Page down”
on their own. Prefix single letters, digits, Home, End and Delete with “press”.
Say **“Enter”** alone to press the actual Enter key once. Check focus first.
It can accept a palette result, open a focused issue, insert a newline,
submit a form, send a prompt or run a terminal command. It bypasses Dexter’s
draft checks. “Press Enter” and “Hit Enter” retain their guarded T3 send behaviour.

Keep Chrome focused. Dexter uses a Linux virtual keyboard, so desktop shortcuts
can take precedence over the web page. A keyboard edit can invalidate automatic
send. No clipboard contents go to the router.

**Closing tabs, windows and applications.** Ctrl+W, Ctrl+Q, Ctrl+Shift+W,
Ctrl+Shift+Q, Alt+F4 and Ctrl+F4 open a confirmation dialog. Check the action
and shortcut, then say **“Confirm”** or click **Confirm** within ten seconds
of the request. Say **“Cancel”**, click **Cancel** or press Escape to dismiss.
Any other phrase cancels without becoming a draft. Switching tabs, navigating,
losing focus, disconnecting or timing out also cancels. A new request stops
pending automatic sends. Close help before requesting a shortcut. If the dialog
cannot open on the focused page, the shortcut cannot run.

**Always blocked.** Ctrl+Alt+F1 through Ctrl+Alt+F12 and Ctrl+Alt+Delete
remain blocked in any modifier order, including with Shift.

For a quiet optional tone, create `~/.config/dexter/shortcut-chime` and
restart Dexter. Remove it and restart to turn sound off. Chrome may suppress
audio on pages where you haven't interacted yet.

To extend the local policy, edit `EXTRA_SENSITIVE` and `EXTRA_BLOCKED` in
`src/dexter/keys.py` and restart Dexter. For example, use
`EXTRA_SENSITIVE = {"LEFTCTRL+R": "Reload page"}` and
`EXTRA_BLOCKED = {"LEFTALT+LEFTCTRL+T"}`. Sort modifier names alphabetically
before the base key. Blocks always take priority. The native host checks the
same rules again before pressing keys.

### Voice command reference

Say **“Hey Dexter, show phrases”** to open the command list on the current
T3 or web page. When already awake, you can also say **“What can I say?”**,
**“Phrase help”** or **“Show commands”**. The panel uses your configured wake
and sleep phrases and lists the local command aliases.

Say **“Scroll down”** or **“Scroll up”** to read the list, then **“Close help”**
to return to the page. Escape and the close button work too. Opening help
cancels pending automatic submission. While help is open, dictation and send
commands leave the draft alone. Chrome internal pages cannot display the panel.

### Conversational sending (experimental)

After waking Dexter, say “Enable auto send”, “Enable automatic sending”,
“Enable auto mode” or “Set auto mode”. With Qwen intent routing enabled, Dexter checks
ordinary voice dictation with the local model during the two-second silence
window. The model receives up to 800 characters of recent speech from the
same verified draft. A trailing comma or ellipsis keeps the draft open.
A missing, late or invalid verdict cannot authorize a send. Without Qwen,
Dexter uses the Python length and unfinished-ending rules.

Say “wait” to keep the draft, continue speaking to extend it, or say “send it”
to submit explicitly. “Disable auto send” or “Disable automatic sending” returns to manual.
The Chrome listener remembers your choice across sleep and restarts in
~/.config/dexter/automatic-sending. `AUT` indicates automatic sending is on.
Changing tabs or windows cancels a pending send. Automatic sending requires
an unchanged Dexter draft and a normal Send or Submit message action. When T3 offers
Queue or Steer, Dexter shows **BSY** and checks the original tab once a
second. Both “Send it” and automatic submission wait for the ordinary submit
button. Keep the same thread and tab focused. Dexter never clicks Queue or
Steer. After clicking Send, Dexter immediately returns to **AUT** or **MAN**.
The toast confirms the click. Check T3 for acknowledgement. Temporary badges
show the global mode in their tooltip.

Say **“Wait”** or **“Cancel send”** to keep the draft without submitting it.
New speech, draft edits, navigation, losing focus and stopping Dexter cancel
a deferred send. A newly dictated continuation can start a fresh automatic
countdown. The wait is in memory and does not survive a restart.

Completion detection is experimental. A long pause may submit
an unfinished thought. Short fragments and trailing connectors can leave a draft unsent.
Use manual sending when premature submission would matter.

For custom phrases put `{"wake":"Hey Juno","sleep":"Goodbye Juno"}` in
~/.config/dexter/phrases.json. Restart the host after changes.

Use `uv run dexter simulate` (one utterance per line) or `uv run dexter listen`
(microphone) to print actions without controlling Chrome. Run `uv run pytest`,
`uv run pyright src tests` and `node --test tests/bridge.test.cjs` for checks.

For an offline routing trace, run `uv run dexter diagnose` and type one
utterance per line. It starts awake with automatic sending enabled in memory
and uses default phrases. Each JSON line shows the normalized phrase, match
method and decision, including any thread target or potential automatic
send. Fuzzy matches also show the candidate, similarity out of 100 and gap
to the next distinct action. No microphone, models, browser or keyboard
are used. An inspect decision needs the live sidebar to resolve a title.

## Local T3 conversation

Wake Dexter in a focused English T3 tab. Pause between requests. The Chrome
worker reads the rendered sidebar on demand, so a busy coding agent need
not answer or run a tool. Try these requests.

- “Open the sidebar”, “collapse the left panel” or “show me the thread
  list” controls the left sidebar.
- “Open the side panel”, “close the right sidebar” or “toggle the workspace
  panel” controls the right workspace panel. “Side pane” works too.
- “Bring up thread details” or “hide the details panel” controls thread
  details. All three controls accept open, close, show, hide and toggle.
  Try “Could you please open the side panel for me?”
  Commands must match the whole utterance. Use “dictate literally” to type
  a command. If T3 exposes no panel state, only toggle works.
- “Open a new thread”. New thread clicks T3's main sidebar button and uses its
  configured default project behaviour.
- “Switch to thread Dexter PR Manager”, “switch thread to Dexter PR Manager”,
  “switch to the Release T3 thread”
  or “switch to thread named Speech in Dexter”.
  The latter includes the displayed project name.
- “Take me back to the thread about microphone latency” searches for
  “microphone latency”. If that fails, the optional local model sees the
  full description, including “about”. Descriptions require a numbered
  choice even when just one row matches.
- “Most recently active thread” picks the shortest displayed age among
  other rows. “Last thread” asks you to clarify whether you mean “go back”
  or “latest thread”. “Go back” and “go forward” follow up to 50 active threads
  observed during sidebar requests in this document. A manual visit between
  requests may be missed. Switching documents resets this history.
- “Which threads are busy?” looks for Working, Goal and Setting up.
  “Which threads need input?” looks for Input, Approval and Needs you.
  Waiting alone doesn't establish that a human must act.

Try “could you please switch to the previous tab?” or “next thread please”.
Dexter strips conversational wording for navigation only. For short navigation
commands it also checks spelling locally with RapidFuzz. It requires at least
88/100 similarity and a six-point lead over the next action. Close calls
ask you to repeat the command. “Go to previous tag” stays in the draft
without arming auto-send because “tag” could be a misheard “tab”.
Short unsupported destinations such as “open the settings tab” receive
guidance. “Go to thread two” looks for a title, while “choose thread two”
selects a numbered suggestion. Keyboard shortcuts, sending, discarding,
selecting a result and creating a thread never use spelling correction.

For titles longer than five words, titles with connecting words like “and”
or “in”, or titles that sound like code, use “switch to the thread called …”
followed by the full title. Dexter keeps ambiguous requests like “open
thread dump file” or “switch to tabs instead of spaces” as editable text
without starting auto-send. The same applies to ambiguous wording like
“move to the GPU thread”. Say “switch to thread GPU” to navigate or
“send it” to submit the draft.
“Go back to thread safety” stays in your prompt.
“Switch to the main thread”, “what is running?” and “show me the one where
the tests fail” remain ordinary prompts. To dictate an exact command, say
**“Dictate literally, open a new thread”**. Dexter puts “open a new thread”
in the composer without classifying it or arming automatic submission for
that utterance. Say “send it” separately. The normal auto-send preference
still applies to subsequent dictation.

A shortcut confirmation takes priority, including over literal dictation.
While it is open, a navigation command cancels the shortcut and consumes
that utterance. Repeat the command
after the prompt closes. “Confirm” cannot choose a thread, and opening a
shortcut prompt clears the displayed thread choices.

Read the answer in T3. For duplicates, partial names, spelling matches, tied ages and model
suggestions, say “choose thread one” through “choose thread five” within
30 seconds. You can also say the number alone or click the corresponding
row in the picker. Weak spelling matches always need confirmation, even if
only one result appears. Repeat with a more specific name if the right choice is missing.
Only a unique exact name, history destination, unique recent result or
explicit choice can directly select a row. Ordinary coding requests such
as “implement a thread switcher” remain dictation. Use the forms above.
Recognised incomplete requests such as “switch to thread” display guidance
and cancel pending sends. Other unrecognised phrasing may still become a
prompt, especially with auto-send on.

You can switch threads or start a new one with an unsent draft. T3 manages
each thread’s draft. Dexter leaves the content alone, cancels automatic and
deferred sends and forgets its permission to send or discard that draft.
When you return, review the text and say “Enter” to submit it directly or
dictate more to resume guarded sending. Switching while an attachment
is being prepared is best avoided because attachment-only drafts may not
be detectable. Dexter checks the document, URL, selected row and sidebar
again before clicking. A change to relative age alone cancels a most-recent
selection but leaves a named selection valid. If the sidebar changes,
repeat the request.

The selectors were checked against the T3 0.1.17 client bundle. Live layout,
control visibility and click behaviour still need verification.
Expand the relevant projects first. Only rendered rows are available,
up to 100 rows and a bounded snapshot size.
Custom layouts, hidden fields, translated labels, and project names identical
to status labels can affect results. Recent activity uses relative labels
such as now, 2m, 1h, 3d and 1w and ignores unknown ages. Status reports are
limited to those rows. Simulation prints requests
without inspecting a browser.

### Optional local description matching

With an existing llama.cpp server build and an instruction-tuned GGUF,
try a 4–8B model such as Qwen2.5-7B-Instruct Q4_K_M. For an RTX 3090 use
a CUDA build and run the server separately on loopback.

```sh
llama-server -m /path/to/Qwen2.5-7B-Instruct-Q4_K_M.gguf \
  --alias local --host 127.0.0.1 --port 8091 -c 8192 -ngl 99
```

Use `-ngl 0` for CPU inference. In another shell enable the local resolver
and restart Dexter after reloading the unpacked extension.

```sh
mkdir -p ~/.config/dexter
printf '8091\n' > ~/.config/dexter/llama-port
```

The local model only suggests matches for unresolved thread requests.
The port file disables optional Claude routing even if the port is invalid.
Remove it and restart to disable local inference. Also remove the
`use-claude` marker to keep remote classification off. Use a trusted local
server and check its logging settings. Only the normalized target and up
to 40 indexed sidebar names with project, age, status and current flags
go to the fixed IPv4 loopback address. No audio or message bodies are
needed. Proxy settings and redirects are disabled. A single request may
generate at most 32 tokens within a four-second deadline. The output can
only propose displayed indices. Timeouts or invalid responses leave the
composer alone. No model runs for exact commands or at idle. Server weights
may remain resident. Parakeet and Silero continue on CPU.

To measure locally, record the model, quantization, context, build and GPU
offload. Compare 60 seconds idle before and after starting the server with
`nvidia-smi --query-gpu=timestamp,utilization.gpu,memory.used,power.draw --format=csv -l 1`.
Repeat ten exact commands and ten descriptive requests against the same
sidebar. Record end-of-speech to visible response, server prompt and decode
times, peak VRAM, wrong proposals and timeouts. Separate the first cold
request from warm median and worst latency. Confirm the server receives
no exact-command or idle requests. Repeat with GPU offload disabled or
adjust the GPU layers if sharing memory with another workload.

### Optional conversational routing in T3

Extension 0.1.11 and the matching native host can use Qwen3 4B Instruct
on a trusted local llama.cpp server. This is a separate opt-in from
description matching. Start in manual send mode. Unfamiliar wording can
still be mistaken for dictation, especially without a clear UI reference.

```sh
llama-server -m "$MODEL" --host 127.0.0.1 --port 8091 --alias local \
  -ngl 99 -c 8192 -np 1 --no-ui --log-disable
```

Set `MODEL` to the GGUF path. Keep the server private and disable request
logging. In another shell, enable routing and restart the listener after
reloading the extension.

```sh
mkdir -p ~/.config/dexter
printf '8091\n' > ~/.config/dexter/intent-port
```

Remove `intent-port` and restart to disable it. Either local port file,
even an invalid one, suppresses Claude. Remove `use-claude` as well if you
want remote classification to stay off after removing the ports.

- Exact commands, shortcut confirmation and “Dictate literally …” still
  run first. Literal dictation always requires manual send. Try “Switch
  back”, “Switch to the window navigation thread”, “Bring up the sidebar”
  or “Which chats are awaiting my reply?” History needs previous observed
  thread visits in the same document.
- Python filters common coding prompts, reports and quotations and looks
  for a direct request or status question of up to 320 characters. Other
  speech stays dictation. “Add a button to show thread details” and
  “Go back to thread safety” are prompts. Questions about causes or how
  a command works and requests for a future condition stay dictation.
  For an immediate action, try “Restore the sidebar” or “Switch back”.
  A named destination without a chat reference can be mistaken for a
  non-navigation request. Say “Switch to thread named …” for those titles.
- Only local T3 supplies browser context. The fixed IPv4 loopback endpoint
  receives the candidate text, app, current title, up to 40 visible names
  including projects (100 characters each), up to three recent visible
  names, panel and help states and whether a draft exists. No composer
  contents, audio, URLs or thread IDs go to the model. Simulation prints
  the routing request without browser context or inference.
- Grammar and Python limit replies to draft, clarification, visible title
  suggestions, history, status, sidebar, workspace panel, details and voice help.
  Say “Choose thread one” to accept a suggested match. Even a single model
  nomination needs confirmation. Panel toggles require the word “toggle”.
  The classifier can dismiss voice help only when it is open. It cannot
  send, discard, approve, change settings or issue shortcuts.
- Automatic sending checks ordinary voice drafts, including conversational
  questions with no eligible UI action. Ambiguous controls, routing failures
  and keyboard edits hold the draft for review. Look for `HLD` and the
  reason in the popup. Say “Send it” or “Discard draft”.
- If you continue speaking while classification is pending, Dexter ignores
  the model reply. The native host keeps the first sentence in memory and
  joins it with your next dictated sentence in order as one manual draft.
  A second conversational request during this interval also counts as text.
  Exact commands still take precedence. Say “Wait” or “Cancel” to abandon
  the pending sentence. “Discard draft” still discards an owned draft.
  Chrome and the native host allow six seconds for the routing request.
  If speech resumes in that interval, they allow up to 35 seconds from
  speech onset for a continuation. Noise without a transcript cannot
  extend that deadline again. A failed inspection, loss of focus or tab
  change abandons the request. After abandonment or expiry, the next
  dictated sentence starts separately and may be held for manual review
  to prevent a partial automatic send. Check the badge and repeat any
  missing text in the intended T3 composer.
- The request has a four-second inference deadline and a 12-token output
  limit. For a timeout, invalid answer, busy resolver or unavailable server,
  Dexter keeps the original speech as a manual draft only if the focused T3
  document, location, navigation entry and unedited composer still match.
  An oversized or unreadable sidebar also falls back to manual dictation.
  Changes to unrelated rows do not block a draft. Selection and status
  replies still require matching rows and activity. A hidden sidebar limits
  status and history. A dialog, lost focus, changed editor or stale request
  can prevent insertion entirely. Hover over the badge for the reason.
  A different app would need its own
  resolver, browser context checks and execution policy.

To supply examples, optionally create `~/.config/dexter/intent-examples.json`
and restart. Use a JSON object with up to 16 short synthetic examples
(160 characters each, 8 KiB file limit). Only fixed labels from
`src/dexter/intent.py` are accepted. Examples guide the classifier for
eligible requests. They cannot add actions or bypass the Python rules.
Dexter neither collects transcripts for this file nor trains the model.

```json
{"Show the patch in the report": "draft", "Bring back my last chat": "back"}
```

#### Reproduce the routing evaluation

With the server above running, use a clean checkout and run

```sh
uv run --locked python evaluation/run.py 8091 evaluation/trial.txt \
  evaluation/held-out.txt evaluation/final.txt evaluation/regression.txt \
  evaluation/fresh.txt evaluation/blind.txt evaluation/paraphrases.txt \
  evaluation/validation.txt evaluation/mixed.txt evaluation/continuation.txt
```

Stop the server afterwards. The runner uses synthetic text, a fixed sidebar
and seeded history, with no user config, Chrome or microphone. It times the
production router and resolver after warmup and reports mismatches by line.
A correct single suggestion counts as a title match, multiple options count
as clarification. Timings exclude speech recognition, Chrome and confirmation.
The runner enables automatic sending and counts tokens issued for controls
and dictation separately. It never sends anything. Help is open for dismissal
cases. The first nine sets informed development. The continuation set was
reserved for this revision. Use new examples for future blind tests.

Run `uv run --locked python evaluation/sentence.py 8091` against a local Qwen server to
compare completion decisions with the Python heuristic. The synthetic
examples exercise the required phrases, development set and held-out set.
This measures verdicts, including false approvals, without submitting drafts.

## Target session

> Hey Dexter.  
> Switch to the next T3 thread.  
> Ask Claude to review the changes and run the tests.  
> Switch to GitHub and show links.  
> Click Alpha Bravo.  
> Dexter, go to sleep.

Between wake and sleep phrases, Dexter should use the active application
and recent conversation to distinguish a prompt for a coding agent from
a desktop command. You shouldn't need to switch modes. If the destination
is unclear, Dexter should ask before sending anything.

## First milestone

Complete a prompt and review cycle without touching the mouse or keyboard
on Ubuntu GNOME with Wayland.

- Recognise configurable wake and sleep phrases and show when Dexter is listening.
- Transcribe speech locally with Parakeet, leaving T3's built-in dictation available.
- Route prompts to the intended T3 thread and support scrolling and thread switching.
- Use [Vimium](https://github.com/philc/vimium) for Chrome navigation and spoken
  link hints. For example, “Alpha Bravo” selects the hint `AB`.
- Keep approvals explicit and let the user cancel a pending action.

GNOME window switching and Settings are also in scope. Direct terminal control
and arbitrary shell execution are out of scope.

## License

[MIT](LICENSE)

## Optional Claude routing

Set CLAUDE_API_KEY or ANTHROPIC_API_KEY in your environment or ~/.env.
Protect the file with mode 600. To opt in, run
`mkdir -p ~/.config/dexter && touch ~/.config/dexter/use-claude` and restart
Dexter. Remove that marker and restart to disable. This applies to simulate
and listen as well as Chrome.

The local thread resolver never uses Claude. With Claude enabled and neither
`llama-port` nor `intent-port` present, exact commands, literal dictation and phrases containing
“thread” or “threads” still stay local. Other short phrases that resemble
navigation requests (up to 14 words and 160 characters) may be sent as text
to Claude Haiku 5.5, including dictation that matches that pattern. Standard
API charges apply. No audio, screenshots, page content or history are included.
The model can select adjacent tabs or threads, scroll, or request link hints.
Unrecognised replies and API errors fall back to the original draft text.
Review the draft before saying “send it”.
