// Entry point: loads the theme's fonts, builds the processor and the editor on the canvas.
import * as theme from './ui/theme.js';
import { LookAndFeel } from './ui/lookandfeel.js';
import { Component, Desktop } from './ui/juce/component.js';
import { FD2Processor } from './plugin/processor.js';
import { Colour } from './ui/juce/colour.js';

const errorBox = document.getElementById('fd2-error');
const report = (msg) => { errorBox.textContent += msg + '\n'; document.title = 'ERROR: ' + msg; };
window.addEventListener('error', (e) => report(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => report(String(e.reason && (e.reason.stack || e.reason.message) || e.reason)));

async function start() {
  await theme.loadFonts(new URL('../fonts/', import.meta.url).href);
  const proc = new FD2Processor();
  theme.apply(proc.uiTheme);
  theme.setCustomColours(proc.uiMainColour ? Colour.fromString(proc.uiMainColour) : null,
    proc.uiSecondColour ? Colour.fromString(proc.uiSecondColour) : null);
  theme.setUiScale(proc.uiScale);

  const root = new Component('root');
  const lf = new LookAndFeel();
  const canvas = document.getElementById('fd2');
  const desktop = new Desktop(canvas, root, lf);
  window.fd2 = { proc, desktop, root };

  const params = new URLSearchParams(location.search);
  if (params.get('test') === 'synth') {
    const { SynthPanel } = await import('./ui/synthpanel.js');
    const { MidiKeyboardComponent, MidiKeyboardState, TooltipWindow, ColourIds } = await import('./ui/juce/widgets.js');
    const panel = new SynthPanel(proc);
    root.addAndMakeVisible(panel);
    const state = new MidiKeyboardState((d) => proc.sendMidi(d));
    const kb = new MidiKeyboardComponent(state);
    kb.setColour(ColourIds.MidiKeyboardComponent.whiteNoteColourId, theme.keyWhite);
    kb.setColour(ColourIds.MidiKeyboardComponent.blackNoteColourId, theme.keyBlack);
    kb.setColour(ColourIds.MidiKeyboardComponent.keySeparatorLineColourId, theme.keyLine);
    kb.setColour(ColourIds.MidiKeyboardComponent.keyDownOverlayColourId, theme.accent.withAlpha(0.6));
    kb.setColour(ColourIds.MidiKeyboardComponent.mouseOverKeyOverlayColourId, theme.accent.withAlpha(0.25));
    kb.setColour(ColourIds.MidiKeyboardComponent.textLabelColourId, theme.textFaint);
    kb.setAvailableRange(24, 108);
    root.addAndMakeVisible(kb);
    new TooltipWindow(root);
    root.resized = () => {
      panel.setBounds(0, 0, root.getWidth(), 120);
      kb.setBounds(0, 124, root.getWidth(), 56);
      kb.setKeyWidth(kb.getWidth() / 50);
    };
    root.resized();
    root.paint = (g) => g.fillAll(theme.background);
    root.repaint();
    document.title = 'ready';
    return;
  }

  // Like the standalone app, a launch starts from the init patch. The one exception is the reload that applies a
  // new theme, which hands the sound over (the desktop app keeps it while its window is reopened).
  try {
    const session = JSON.parse(localStorage.getItem('fd2.session') || 'null');
    localStorage.removeItem('fd2.session');
    if (session && session.patch) {
      proc.loadPatchText(session.patch, session.file || 'Session.fd2patch');
      if (!session.file) proc.patchFileName = '';
      proc.document().clearHistory();
      proc.setStatus('Theme: ' + theme.themeName(theme.themeIndex(proc.uiTheme)));
    }
  } catch { /* a damaged hand-over: keep the init patch */ }

  const { FD2Editor } = await import('./ui/editor.js');
  const editor = new FD2Editor(proc, lf);
  window.fd2.editor = editor;
  root.addAndMakeVisible(editor);
  root.resized = () => editor.setBounds(root.getLocalBounds());
  root.resized();
  canvas.focus();

  // Browsers only start audio after a click or a key press; MIDI input is asked for at the same time.
  const startAudio = () => {
    window.removeEventListener('pointerdown', startAudio, true);
    window.removeEventListener('keydown', startAudio, true);
    proc.startAudio().catch((e) => report('Audio: ' + (e && e.message ? e.message : e)));
    if (navigator.requestMIDIAccess) {
      navigator.requestMIDIAccess().then((access) => {
        const hook = (input) => { input.onmidimessage = (m) => { if (m.data.length >= 2 && m.data[0] < 0xf0) proc.sendMidi([...m.data]); }; };
        access.inputs.forEach(hook);
        access.onstatechange = (e) => { if (e.port && e.port.type === 'input' && e.port.state === 'connected') hook(e.port); };
      }).catch(() => { /* no MIDI permission: the on-screen keyboard still plays */ });
    }
  };
  window.addEventListener('pointerdown', startAudio, true);
  window.addEventListener('keydown', startAudio, true);
  document.title = 'FunctionDesigner2';
}

start().catch((e) => report(e.stack || String(e)));
