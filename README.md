# Dexter

Dexter is an experimental open-source voice controller for hands-free development
with T3 Code, Chrome and GNOME on Linux.

**Status** — First prototype. Live Chrome integration still needs testing.

## Try the prototype

Use Linux with PipeWire, uv, Chrome, Vimium and write access to /dev/uinput.
Run these commands from the checkout.

```sh
uv sync
uv run dexter download
uv run dexter install
```

Download fetches checksum-pinned Parakeet and Silero models into
~/.cache/dexter. Install registers a Chrome native host for the checkout path.
In chrome://extensions enable Developer mode and Load unpacked, select the
chrome directory, then pin Dexter. The extension requests HTTP and HTTPS page
access to support scrolling and Vimium. The T3 integration currently targets
http://127.0.0.1:3773 and the English T3 interface.

Click the extension to start. ZZ waits for “Hey Dexter”, ON accepts speech,
and ? indicates a problem (hover for details). Pause after each command.
“Dexter, go to sleep” suspends routing. Click again to release the microphone.
While asleep, speech is still transcribed locally to detect the wake phrase.
The CPU runs both models. No model service or API key is needed.

- Say “next thread”, “previous thread”, “toggle diff”, “scroll down” or
  “scroll up”. Switch with “next tab” or “previous tab”.
- Say “show links”, then “click Delta Foxtrot” for DF within 15 seconds.
  “Cancel” dismisses hints. Keep Chrome focused during virtual key input.
- Other speech goes into an empty T3 composer or appends to Dexter's draft.
  Review it, then say “send it” or “discard draft”. Send requires a matching
  unchanged draft in the same page. There is no automatic approval action.

For custom phrases put `{"wake":"Hey Juno","sleep":"Goodbye Juno"}` in
~/.config/dexter/phrases.json. Restart the host after changes.

Use `uv run dexter simulate` (one utterance per line) or `uv run dexter listen`
(microphone) to print actions without controlling Chrome. Run `uv run pytest`,
`uv run pyright src tests` and `node --test tests/bridge.test.cjs` for checks.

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
