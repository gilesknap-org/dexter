# Dexter feature backlog

These are future ideas for hands-free work in T3. The phrases below describe
proposed behaviour or regression checks for existing commands.

## Edit and cancel dictation

- “Scratch that” removes the last dictated segment. “Delete the last sentence”
  works across segment boundaries.
- “Replace X with Y” edits the current draft. Clarify which occurrence if
  several match.
- “Actually, what I meant was …” replaces the previous statement. “Start
  again” clears the current draft and keeps listening.
- Preserve the distinction between “Wait” or “Cancel send”, which keep the
  draft, and “Discard draft”, which clears it.
- Cancel pending sends before editing. Verify the draft and destination before
  changing text, then refresh the tracked draft before allowing a send. If
  the text has changed unexpectedly, keep the user's edits intact.

## Ask a side question while the main agent is busy

- Recognise “slash BTW”, “slash by the way”, “slash side” and “ask a side
  question”. Invoke the corresponding T3 `/btw` or `/side` command after
  checking which commands the installed version supports.
- Accept the question in the same utterance or the next one. Keep the main
  draft intact and verify the side destination before sending.
- Explore “By the way, …” as a natural shortcut. Test ordinary dictation
  containing that phrase before enabling it.

## Navigate side panels

- Support “switch to side panel”, “back to the main conversation”, “next
  side panel tab”, “previous side panel tab” and “close panel”. Keep side
  panel tab commands distinct from Chrome tab commands and existing sidebar controls.
- Open the diff or select a side chat by name. Clarify ambiguous names.
- Track drafts separately for each conversation. Cancel pending sends on
  target changes and verify the destination again immediately before sending.
  Use the extension for UI focus.

## Manage projects and threads

- Create a project from a folder and name. Move threads between projects,
  respecting T3 restrictions on running threads.
- Settle or unsettle, pin or unpin, rename and delete threads. Require
  confirmation by name for deletion.
- Preview the exact affected threads before bulk changes and ask for
  confirmation. Recheck the selection before applying it.
- Support “undo that” for reversible changes by recording prior state.
  Do not promise recovery of deleted threads.

Prefer supported T3 APIs where available. Verify which tools an external
Dexter client can access with its own grants. The tools available to an
agent inside T3 do not establish external access. Use the Chrome extension
for remaining UI actions and respect disabled controls.

## Dismiss phrase help by voice

- While help is open, accept “close”, “dismiss” and “cancel” to close it.
  Leave the draft intact and preserve existing commands outside help.
- Regression check for the existing “Close help” and “Hide phrases” commands.
  A historical trial reported inconsistent voice recognition. Compare standalone
  commands while awake with “Hey Dexter, close help” from sleep in simulation.
  Check that an unrecognised phrase cannot end up in a draft while help is open.
- For optional voice coverage, try each phrase after “show phrases” and scrolling.
  Check the panel closes without sending or editing a draft.
