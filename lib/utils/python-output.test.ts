import { describe, expect, it } from "vitest";
import { lastErrorLine } from "./python-output";
import { OPENS_WINDOW_RE, WINDOW_IMPORT_RE } from "./window-code";

describe("lastErrorLine", () => {
  it("is the last non-empty line of a traceback", () => {
    expect(lastErrorLine("Traceback (most recent call last):\n  File x\nZeroDivisionError: division by zero\n\n")).toBe(
      "ZeroDivisionError: division by zero"
    );
  });

  it("is undefined for empty output", () => {
    expect(lastErrorLine("")).toBeUndefined();
    expect(lastErrorLine("  \n \n")).toBeUndefined();
  });
});

describe("window detection", () => {
  it.each(["import tkinter", "from tkinter import ttk", "  import turtle", "import PyQt6.QtWidgets", "from kivy.app import App"])(
    "%s opens a window",
    (code) => {
      expect(WINDOW_IMPORT_RE.test(code)).toBe(true);
      expect(OPENS_WINDOW_RE.test(code)).toBe(true);
    }
  );

  it("treats pygame and matplotlib show as windows only for the wider check", () => {
    expect(WINDOW_IMPORT_RE.test("import pygame")).toBe(false);
    expect(OPENS_WINDOW_RE.test("import pygame")).toBe(true);
    expect(OPENS_WINDOW_RE.test("plt.show()")).toBe(true);
  });

  it("does not take a word inside text for an import", () => {
    expect(WINDOW_IMPORT_RE.test("x = 'import tkinter'")).toBe(false);
    expect(WINDOW_IMPORT_RE.test("import tkinterfoo")).toBe(false);
    expect(OPENS_WINDOW_RE.test("print('hello')")).toBe(false);
  });
});
