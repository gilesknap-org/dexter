# Dexter

Dexter is a planned open-source voice controller for hands-free development
with T3 Code, Chrome and GNOME on Linux.

**Status** — Design stage. There is no runnable software yet.

## A typical session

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
