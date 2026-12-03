# FunctionDesigner2 for the browser

A port of the FunctionDesigner2 standalone app that runs in a web page. It is plain JavaScript (ES modules), with no build step and no server-side code: the formula engine, the renderer, the synth and every panel of the editor run in the browser.

## Hosting it

Upload these to any static web host, keeping the folder structure:

- `index.html`
- `src/`
- `fonts/`

Leave out `tools/` (test scripts) and this README.

Requirements:

- **HTTPS.** Browsers only allow audio worklets in a secure context (HTTPS, or `localhost` while testing).
- **JavaScript MIME type.** `.js` files must be served as `text/javascript`, which every common host does already.
- **No special headers.** The app does not use `SharedArrayBuffer`, so it needs no cross-origin isolation headers.

To put it inside another page, embed it in an iframe and allow audio and MIDI:

```html
<iframe src="/functiondesigner2/index.html" width="1360" height="1000"
        allow="autoplay; midi" style="border:0"></iframe>
```

To try it locally:

```
cd web
python -m http.server 8123
```

Then open <http://localhost:8123/>.

## How it differs from the desktop app

| Desktop | Browser |
|---|---|
| Audio starts when the app opens | Audio starts on the first click or key press, because browsers require a user gesture |
| Audio/MIDI settings window | MIDI inputs are connected automatically after the browser asks for permission; audio uses the default output |
| Open / Save patch use file dialogs | Chrome and Edge use their file pickers, and Save writes back to the opened file. Other browsers open with a file chooser and save as a download |
| Init patch, user blocks and settings kept in the app's settings file | Kept in the browser's local storage. Patches are ordinary `.fd2patch` files in both, so they move between the two |
| Theme changes apply when the window is reopened | The page reloads at once and keeps the current sound (undo history starts over) |
| Minimum window size 1100 × 760 | Smaller windows scale the whole UI down to fit |
| — | Ctrl+S saves and Ctrl+O opens a patch, so the browser's own save-page and open-file shortcuts don't trigger |
| Paste reads the system clipboard | Paste asks the browser for clipboard access; if it is refused, it pastes the node copied last in the app |

## Layout

The source mirrors the C++ tree:

| Folder | Contents |
|---|---|
| `src/core/` | Formula parser, compiler, renderer, mutator and document, ported from `src/core/` |
| `src/engine/` | Synth voices, effects, and the JUCE DSP pieces they use (ADSR, reverb) |
| `src/plugin/` | The processor (document, parameters, patches) and the render worker |
| `src/audio/worklet.js` | The audio thread, an AudioWorklet that runs the synth |
| `src/ui/juce/` | A small JUCE-like component framework drawn on one canvas: components, buttons, sliders, menus, the keyboard, and text layout that matches JUCE 8 |
| `src/ui/` | Every panel of the editor, ported from `src/ui/` |

A render worker builds the wavetables, the audio worklet plays them, and a `MessageChannel` passes tables from the worker to the worklet without going through the page.

## Licences

- **Fonts:** each font's licence is in `fonts/licenses/`.
- **JUCE:** parts of this port are translations of JUCE code: the reverb, ADSR, LookAndFeel drawing and text layout. JUCE's licence (AGPLv3 or a commercial JUCE licence) covers those parts, as it does the desktop app.
