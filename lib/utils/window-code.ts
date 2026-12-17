// Programs that open a window: they run until the window is closed. Used by the server (such code is not run in the
// background) and by the console (closing it is how it normally ends).
export const WINDOW_IMPORT_RE = /^\s*(?:import|from)\s+(?:tkinter|turtle|customtkinter|PySide6|PyQt6|kivy)\b/m;
// Also pygame and plots: they open a window too, but can be run in the background without a screen.
export const OPENS_WINDOW_RE =
  /^\s*(?:import|from)\s+(?:tkinter|turtle|customtkinter|PySide6|PyQt6|kivy|pygame)\b|\bplt\.show\s*\(|\.show\(\)\s*$/m;
