"""Small desktop GUI for local recording transcription."""

from __future__ import annotations

from datetime import datetime
import queue
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

from .debug_report import write_debug_report
from .diagnostics import collect_cuda_diagnostics
from .engine import DEFAULT_MODEL, RECOMMENDED_MODELS, transcribe_file
from .model_manager import download_model

try:
    from tkinterdnd2 import DND_FILES, TkinterDnD
except ImportError:  # Drag-and-drop is optional; file picker still works.
    DND_FILES = None
    TkinterDnD = None


class TranscriberApp:
    def __init__(self) -> None:
        root_cls = TkinterDnD.Tk if TkinterDnD else tk.Tk
        self.root = root_cls()
        self.root.title("Moodle Hoarder Transcriber")
        self.root.geometry("760x560")
        self.root.minsize(680, 480)

        self.input_path = tk.StringVar()
        self.output_dir = tk.StringVar()
        self.model = tk.StringVar(value=DEFAULT_MODEL)
        self.device = tk.StringVar(value="cuda")
        self.compute_type = tk.StringVar(value="float16")
        self.language = tk.StringVar(value="he")
        self.status = tk.StringVar(value="בחר קובץ הקלטה או גרור אותו לחלון")
        self._messages: queue.Queue[str] = queue.Queue()
        self._worker: threading.Thread | None = None
        self._log_lines: list[str] = []

        self._build_ui()
        self.root.after(150, self._drain_messages)

    def _build_ui(self) -> None:
        frame = ttk.Frame(self.root, padding=18)
        frame.pack(fill="both", expand=True)

        title = ttk.Label(frame, text="Moodle Hoarder Transcriber", font=("Segoe UI", 18, "bold"))
        title.pack(anchor="w")
        subtitle = ttk.Label(
            frame,
            text="תמלול מקומי להקלטות קורסים בעברית · פלט TXT/SRT/VTT/JSON עם timestamps",
            wraplength=700,
        )
        subtitle.pack(anchor="w", pady=(4, 16))

        drop = ttk.LabelFrame(frame, text="קובץ הקלטה")
        drop.pack(fill="x", pady=(0, 12))
        drop_inner = ttk.Frame(drop, padding=12)
        drop_inner.pack(fill="x")
        self.input_entry = ttk.Entry(drop_inner, textvariable=self.input_path)
        self.input_entry.pack(side="left", fill="x", expand=True)
        ttk.Button(drop_inner, text="בחר קובץ", command=self._choose_file).pack(side="left", padx=(8, 0))
        if DND_FILES:
            self.input_entry.drop_target_register(DND_FILES)
            self.input_entry.dnd_bind("<<Drop>>", self._on_drop)
            drop.configure(text="קובץ הקלטה (אפשר גם Drag & Drop)")

        options = ttk.LabelFrame(frame, text="הגדרות")
        options.pack(fill="x", pady=(0, 12))
        grid = ttk.Frame(options, padding=12)
        grid.pack(fill="x")

        ttk.Label(grid, text="מודל").grid(row=0, column=0, sticky="w")
        ttk.Combobox(grid, textvariable=self.model, values=RECOMMENDED_MODELS, state="readonly").grid(row=0, column=1, sticky="ew", padx=8)
        ttk.Label(grid, text="שפה").grid(row=0, column=2, sticky="w")
        ttk.Entry(grid, textvariable=self.language, width=8).grid(row=0, column=3, sticky="w", padx=8)

        ttk.Label(grid, text="Device").grid(row=1, column=0, sticky="w", pady=(8, 0))
        ttk.Combobox(grid, textvariable=self.device, values=["cuda", "auto", "cpu"], state="readonly").grid(row=1, column=1, sticky="ew", padx=8, pady=(8, 0))
        ttk.Label(grid, text="Compute").grid(row=1, column=2, sticky="w", pady=(8, 0))
        ttk.Combobox(
            grid,
            textvariable=self.compute_type,
            values=["float16", "int8_float16", "int8", "auto", "float32"],
            state="readonly",
        ).grid(row=1, column=3, sticky="ew", padx=8, pady=(8, 0))
        grid.columnconfigure(1, weight=1)

        out = ttk.LabelFrame(frame, text="תיקיית פלט")
        out.pack(fill="x", pady=(0, 12))
        out_inner = ttk.Frame(out, padding=12)
        out_inner.pack(fill="x")
        ttk.Entry(out_inner, textvariable=self.output_dir).pack(side="left", fill="x", expand=True)
        ttk.Button(out_inner, text="בחר תיקייה", command=self._choose_output_dir).pack(side="left", padx=(8, 0))

        action = ttk.Frame(frame)
        action.pack(fill="x", pady=(0, 12))
        self.start_button = ttk.Button(action, text="התחל תמלול", command=self._start)
        self.start_button.pack(side="left")
        ttk.Button(action, text="בדוק GPU", command=self._diagnose_gpu).pack(side="left", padx=(8, 0))
        ttk.Button(action, text="הורד מודל", command=self._download_selected_model).pack(side="left", padx=(8, 0))
        ttk.Button(action, text="מצב בדיקה", command=self._quick_test_settings).pack(side="left", padx=(8, 0))
        ttk.Button(action, text="שמור דוח דיבאג", command=self._save_debug_report).pack(side="left", padx=(8, 0))
        ttk.Label(action, textvariable=self.status).pack(side="left", padx=12)

        self.progress_bar = ttk.Progressbar(frame, mode="indeterminate")
        self.progress_bar.pack(fill="x", pady=(0, 12))

        log_frame = ttk.LabelFrame(frame, text="לוג")
        log_frame.pack(fill="both", expand=True)
        self.log = tk.Text(log_frame, height=12, wrap="word")
        self.log.pack(fill="both", expand=True, padx=8, pady=8)

    def _choose_file(self) -> None:
        path = filedialog.askopenfilename(
            title="בחר הקלטה",
            filetypes=[("Media files", "*.mp4 *.mp3 *.m4a *.wav *.webm *.mov *.mkv"), ("All files", "*.*")],
        )
        if path:
            self.input_path.set(path)
            if not self.output_dir.get():
                self.output_dir.set(str(Path(path).parent / "transcripts"))

    def _choose_output_dir(self) -> None:
        path = filedialog.askdirectory(title="בחר תיקיית פלט")
        if path:
            self.output_dir.set(path)

    def _on_drop(self, event: object) -> None:
        # The payload is a Tcl list: names with spaces come wrapped in {braces}
        # and several files can be dropped at once. Only one is supported here.
        try:
            dropped = self.root.tk.splitlist(getattr(event, "data", ""))
        except tk.TclError:
            dropped = ()
        data = dropped[0] if dropped else ""
        if len(dropped) > 1:
            self._append_log("נגררו כמה קבצים. נבחר רק הראשון (כדי לתמלל כמה ברצף השתמש ב-run_web_windows.bat).")
        if data:
            self.input_path.set(data)
            if not self.output_dir.get():
                self.output_dir.set(str(Path(data).parent / "transcripts"))

    def _diagnose_gpu(self) -> None:
        self._append_log("CUDA/GPU diagnostics:")
        try:
            lines = collect_cuda_diagnostics()
        except Exception as exc:  # noqa: BLE001 - surface diagnostic crashes instead of an unhandled console traceback
            self._append_log(f"  Diagnostics failed: {exc}")
            messagebox.showerror("שגיאה", f"בדיקת GPU נכשלה: {exc}")
            return
        for line in lines:
            self._append_log("  " + line)

    def _current_settings(self) -> dict[str, str]:
        return {
            "model": self.model.get(),
            "language": self.language.get(),
            "device": self.device.get(),
            "compute_type": self.compute_type.get(),
        }

    def _snapshot(self) -> dict[str, object]:
        """Read the form once, on the main thread.

        The user may already pick the next file while a transcription runs, so
        the worker (and its error report) must not read the live fields.
        """

        # Explorer's "Copy as path" wraps the path in quotes.
        input_path = self.input_path.get().strip().strip('"')
        output_dir = self.output_dir.get().strip().strip('"')
        return {
            "input_path": Path(input_path) if input_path else None,
            "output_dir": Path(output_dir) if output_dir else None,
            "settings": self._current_settings(),
        }

    def _default_debug_report_path(self, job: dict[str, object]) -> Path:
        if job["output_dir"]:
            base_dir = job["output_dir"]
        elif job["input_path"]:
            base_dir = job["input_path"].parent / "transcripts"
        else:
            base_dir = Path.cwd()
        timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        return base_dir / f"mh-transcriber-debug-{timestamp}.json"

    def _write_debug_report(self, path: Path, job: dict[str, object], error: BaseException | None = None) -> Path:
        return write_debug_report(
            path,
            **job,
            recent_log=self._log_lines[-500:],
            error=error,
        )

    def _save_debug_report(self) -> None:
        job = self._snapshot()
        default_path = self._default_debug_report_path(job)
        path = filedialog.asksaveasfilename(
            title="שמור דוח דיבאג",
            initialdir=str(default_path.parent),
            initialfile=default_path.name,
            defaultextension=".json",
            filetypes=[("JSON files", "*.json"), ("All files", "*.*")],
        )
        if not path:
            return
        try:
            written = self._write_debug_report(Path(path), job)
        except Exception as exc:  # noqa: BLE001 - surface report errors to user
            messagebox.showerror("שגיאה", f"לא הצלחתי לשמור דוח דיבאג: {exc}")
            return
        self._append_log(f"Debug report written: {written}")
        messagebox.showinfo("דוח דיבאג נשמר", str(written))


    def _download_selected_model(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        self.start_button.configure(state="disabled")
        self.status.set("מוריד/בודק מודל...")
        self.progress_bar.start(12)
        self._append_log(f"Downloading/checking model only: {self.model.get()}")
        self._worker = threading.Thread(target=self._run_model_download, args=(self.model.get(),), daemon=True)
        self._worker.start()

    def _run_model_download(self, model_name: str) -> None:
        try:
            path = download_model(model_name, progress=self._messages.put)
            self._messages.put(f"MODEL_READY:{path}")
        except Exception as exc:  # noqa: BLE001 - surface GUI errors to the user
            self._messages.put("ERROR:" + str(exc))

    def _quick_test_settings(self) -> None:
        self.model.set("base")
        self.device.set("cuda")
        self.compute_type.set("float16")
        self._append_log("Quick test settings applied: model=base, device=cuda, compute=float16.")
        self._append_log("Use this first to verify the pipeline reaches Decoded lines, then switch back to large-v3-turbo.")

    def _start(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        job = self._snapshot()
        if not job["input_path"]:
            messagebox.showerror("חסר קובץ", "בחר או גרור קובץ הקלטה קודם.")
            return
        self.start_button.configure(state="disabled")
        self.status.set("מכין אודיו / טוען מודל / מתחיל תמלול...")
        self.log.delete("1.0", "end")
        self._append_log("Started. If this is the first run, model download/loading can take a few minutes.")
        self.progress_bar.start(12)
        self._worker = threading.Thread(target=self._run_transcription, args=(job,), daemon=True)
        self._worker.start()

    def _run_transcription(self, job: dict[str, object]) -> None:
        settings = job["settings"]
        try:
            paths = transcribe_file(
                input_path=job["input_path"],
                output_dir=job["output_dir"],
                model_name=settings["model"],
                language=settings["language"],
                device=settings["device"],
                compute_type=settings["compute_type"],
                progress=self._messages.put,
            )
            self._messages.put("DONE:" + "\n".join(f"{key}: {value}" for key, value in paths.items()))
        except Exception as exc:  # noqa: BLE001 - surface GUI errors to the user
            try:
                report_path = self._write_debug_report(self._default_debug_report_path(job), job, error=exc)
            except Exception as report_exc:  # noqa: BLE001 - include report failure in GUI error
                self._messages.put("ERROR:" + f"{exc}\nDebug report failed: {report_exc}")
            else:
                self._messages.put("ERROR:" + f"{exc}\nDebug report: {report_path}")

    def _drain_messages(self) -> None:
        while True:
            try:
                message = self._messages.get_nowait()
            except queue.Empty:
                break
            if message.startswith("MODEL_READY:"):
                self.progress_bar.stop()
                self.start_button.configure(state="normal")
                self.status.set("המודל מוכן")
                self._append_log("Model ready: " + message[len("MODEL_READY:"):])
                messagebox.showinfo("המודל מוכן", message[len("MODEL_READY:"):])
            elif message.startswith("DONE:"):
                self.progress_bar.stop()
                self.start_button.configure(state="normal")
                self.status.set("הסתיים")
                self._append_log("Done. Output files:\n" + message[5:])
                messagebox.showinfo("התמלול הסתיים", message[5:])
            elif message.startswith("ERROR:"):
                self.progress_bar.stop()
                self.start_button.configure(state="normal")
                self.status.set("נכשל")
                self._append_log("שגיאה: " + message[6:])
                messagebox.showerror("שגיאה", message[6:])
            else:
                self.status.set(message[:110])
                self._append_log(message)
        self.root.after(150, self._drain_messages)

    def _append_log(self, message: str) -> None:
        timestamp = datetime.now().strftime("%H:%M:%S")
        line = f"[{timestamp}] {message}"
        self._log_lines.append(line)
        self._log_lines = self._log_lines[-1000:]
        self.log.insert("end", line + "\n")
        self.log.see("end")

    def run(self) -> None:
        self.root.mainloop()


def main() -> int:
    TranscriberApp().run()
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
