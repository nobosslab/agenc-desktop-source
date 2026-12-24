import { sendKeys } from "./sendShortcut.js";
import {
  DEFAULT_SHORTCUT_MODEL_PICKER, DEFAULT_SHORTCUT_NEW_SESSION, DEFAULT_SHORTCUT_RECONNECT, type AppSettings,
} from "./settings.js";
import { settingRows } from "./settingsSearch.js";
import { matchesShortcut, type ShortcutSetting } from "./shortcutValidation.js";

export const SHORTCUT_ROWS = settingRows("shortcuts", {
  all: { name: "All keyboard shortcuts", also: ["show all shortcuts", "ctrl /", "cmd /", "reference"] },
  newSession: { name: "New session", desc: "Start with your session defaults.", also: ["new chat"] },
  reconnect: { name: "Reconnect to the daemon", desc: "Reconnect without restarting the daemon." },
  modelPicker: { name: "Open the model picker", desc: "Choose a model from the chat screen." },
  history: { name: "Recall sent messages in an empty chat box", also: ["up", "down", "history"] },
  send: { name: "Send the message", also: ["enter"] },
  newline: { name: "Insert a newline", also: ["shift enter", "line break"] },
  searchSessions: { name: "Search sessions", also: ["ctrl k", "cmd k"] },
  searchSettings: { name: "Search settings", also: ["ctrl f", "cmd f", "find"] },
});

export const EDITABLE_SHORTCUTS = [
  { row: SHORTCUT_ROWS.newSession, setting: "shortcutNewSession", fallback: DEFAULT_SHORTCUT_NEW_SESSION },
  { row: SHORTCUT_ROWS.reconnect, setting: "shortcutReconnect", fallback: DEFAULT_SHORTCUT_RECONNECT },
  { row: SHORTCUT_ROWS.modelPicker, setting: "shortcutModelPicker", fallback: DEFAULT_SHORTCUT_MODEL_PICKER },
] as const;

type ShortcutPreferences = Pick<AppSettings, ShortcutSetting | "modifiedSend">;
export type Chords = readonly (readonly string[])[];
interface Shortcut {
  readonly name: string;
  /** Each chord is pressed together. Separate chords are alternatives. */
  readonly chords: Chords;
}
interface ShortcutGroup {
  readonly title: string;
  readonly shortcuts: readonly Shortcut[];
}

const SHEET_ACCELERATOR = "CommandOrControl+/";

export function acceleratorParts(value: string, platform: string): string[] {
  const mac = platform === "darwin";
  return value.split("+").map(part => {
    switch (part.toLowerCase()) {
      case "commandorcontrol": case "cmdorctrl": return mac ? "Cmd" : "Ctrl";
      case "command": case "cmd": case "meta": case "super": return mac ? "Cmd" : "Super";
      case "control": case "ctrl": return "Ctrl";
      case "alt": case "option": return mac ? "Option" : "Alt";
      case "shift": return "Shift";
      default: return part;
    }
  });
}

export function isShortcutSheetKey(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing" | "repeat">,
  platform: string,
): boolean {
  if (event.defaultPrevented || event.isComposing || event.repeat) return false;
  // German layouts type / with Shift+7. Still require the produced character to be /.
  const accelerator = event.shiftKey && event.code === "Digit7" ? "CommandOrControl+Shift+/" : SHEET_ACCELERATOR;
  return matchesShortcut(accelerator, event, platform);
}

export const sheetKeys = (platform: string) => acceleratorParts(SHEET_ACCELERATOR, platform);
export const newlineKeys = (modifiedSend: boolean) => modifiedSend ? ["Enter"] : ["Shift", "Enter"];

export function fixedShortcuts(platform: string) {
  return {
    history: { row: SHORTCUT_ROWS.history, chords: [["↑"], ["↓"]] },
    searchSessions: { row: SHORTCUT_ROWS.searchSessions, chords: [acceleratorParts("CommandOrControl+K", platform)] },
    searchSettings: { row: SHORTCUT_ROWS.searchSettings, chords: [acceleratorParts("CommandOrControl+F", platform)] },
  };
}

/** Lower case, single spaces, and the apostrophe and dash of a keyboard. */
const plain = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/–/g, "-").replace(/\s+/g, " ").trim();

/** Keeps the shortcuts whose name or one displayed chord contains the query, in their order, and the groups that have any. */
export function filterShortcutGroups(groups: readonly ShortcutGroup[], query: string): readonly ShortcutGroup[] {
  const words = plain(query);
  // The sheet draws a chord as separate keys: "ctrl+k", "ctrl + k" and "ctrl k" are the same. A plus alone is the + key.
  const keys = words === "+" ? words : words.replace(/ ?\+ ?/g, " ");
  return groups.map(group => ({
    ...group,
    shortcuts: group.shortcuts.filter(({ name, chords }) =>
      plain(name).includes(words) || chords.some(chord => plain(chord.join(" ")).includes(keys))),
  })).filter(group => group.shortcuts.length > 0);
}

/** Settings edits the same rows the sheet describes. Resolve live choices only when rendering. */
export function shortcutGroups(settings: ShortcutPreferences, platform: string): ShortcutGroup[] {
  const primary = (key: string) => acceleratorParts(`CommandOrControl+${key}`, platform);
  const item = (name: string, ...chords: Chords): Shortcut => ({ name, chords });
  const fixed = fixedShortcuts(platform);
  const fixedItem = ({ row, chords }: typeof fixed[keyof typeof fixed]): Shortcut => ({ name: row.name, chords });
  return [
    { title: "App and sessions", shortcuts: [
      item(SHORTCUT_ROWS.all.name, sheetKeys(platform)),
      ...EDITABLE_SHORTCUTS.map(({ setting, row, fallback }) =>
        item(row.name, acceleratorParts(settings[setting] || fallback, platform))),
      fixedItem(fixed.searchSessions),
      item("Move between the sidebar, chat and message box", ["F6"], ["Shift", "F6"]),
      item("Move through the sidebar", ["↑"], ["↓"]),
      item("Rename a focused session", ["F2"]),
      item("Open or close a focused project", ["→"], ["←"]),
      item("Open a focused project’s menu", ["Shift", "F10"], ["ContextMenu"]),
    ] },
    { title: "Messages", shortcuts: [
      item(SHORTCUT_ROWS.send.name, sendKeys(settings.modifiedSend, platform)),
      item(SHORTCUT_ROWS.newline.name, newlineKeys(settings.modifiedSend)),
      fixedItem(fixed.history),
      item("Browse commands", ["/"]),
      item("Mention a project file", ["@"]),
      item("Find a skill", ["$"]),
      item("Move through suggestions", ["↑"], ["↓"]),
      item("Accept a suggestion", ["Enter"], ["Tab"]),
      item("Dismiss suggestions or cancel an edit", ["Escape"]),
      item("Save a queued edit or rename a session", ["Enter"]),
      item("Stop following new messages in the transcript", ["PageUp"], ["↑"], ["Home"]),
    ] },
    { title: "Search", shortcuts: [
      item("Find in chat", primary("F")),
      fixedItem(fixed.searchSettings),
      item("Focus chat or Settings search outside a field", ["Type a character"]),
      item("Next match in chat", ["Enter"]),
      item("Previous match in chat", ["Shift", "Enter"]),
      item("Move through sessions or settings", ["↑"], ["↓"]),
      item("Open the selected result", ["Enter"]),
      item("Choose the first matching model or provider", ["Enter"]),
      item("Close search or clear the query", ["Escape"]),
    ] },
    { title: "Menus and navigation", shortcuts: [
      item("Next or previous control", ["Tab"], ["Shift", "Tab"]),
      item("Open a menu or move through options", ["↑"], ["↓"]),
      item("Switch tabs or move between picker columns", ["←"], ["→"]),
      item("Move between prompts or adjust a selector", ["Arrow keys"]),
      item("First or last item", ["Home"], ["End"]),
      item("Activate the focused option, link or plugin", ["Enter"], ["Space"]),
      item("Close a menu, dialog or child chat", ["Escape"]),
    ] },
    { title: "Questions and permissions", shortcuts: [
      item("Pick a numbered choice outside text fields", ["1–9"]),
      item("Submit a typed answer", ["Enter"]),
      item("Skip a question or decline a request", ["Escape"]),
    ] },
    { title: "Browser, terminal and tools", shortcuts: [
      item("Open an address or pull request", ["Enter"]),
      item("Cancel an address edit or close checks", ["Escape"]),
      item("Close a browser or terminal tab", ["Delete"]),
      item("Return focus to terminal tabs", ["Ctrl", "F6"]),
      item("Resize the split pane at the divider", ["↑"], ["↓"]),
      item("Smallest or largest split", ["Home"], ["End"]),
      item("Send an SSH message or submit a Market request", primary("Enter")),
    ] },
    { title: "Pictures and charts", shortcuts: [
      item("Previous or next picture", ["←"], ["→"]),
      item("Pan a picture", ["Shift", "Arrow keys"]),
      item("Zoom in", ["+"], ["="]),
      item("Zoom out", ["-"]),
      item("Reset zoom", ["0"]),
      item("Copy picture", primary("C")),
      item("Save picture", primary("S")),
      item("Move through chart points or activity days", ["Arrow keys"]),
      item("First or last point", ["Home"], ["End"]),
      item("Dismiss a tooltip or close the viewer", ["Escape"]),
    ] },
    { title: "Settings and shortcut editing", shortcuts: [
      item("Save a settings field or a Market name", ["Enter"]),
      item("Save or restore from a Market password field", ["Enter"]),
      item("Reset a shortcut while recording", ["Backspace"]),
      item("Stop recording a shortcut", ["Escape"], ["Tab"]),
    ] },
  ];
}
