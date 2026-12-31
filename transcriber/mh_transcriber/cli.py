"""Command line entrypoint for Moodle Hoarder Transcriber."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

from .debug_report import write_debug_report
from .diagnostics import collect_cuda_diagnostics
from .engine import DEFAULT_MODEL, RECOMMENDED_MODELS, transcribe_file
from .model_manager import choose_model, download_model


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Transcribe course recordings locally with faster-whisper.")
    parser.add_argument("input", type=Path, nargs="?", help="Audio/video file to transcribe, for example lecture.mp4")
    parser.add_argument("--out", type=Path, default=None, help="Output directory. Default: ./transcripts next to the input file")
    parser.add_argument("--model", default=DEFAULT_MODEL, choices=RECOMMENDED_MODELS, help="Model to use. auto picks one for the language and this computer")
    parser.add_argument("--language", default="he", help="Language code. Use he for Hebrew, or empty string for auto-detect")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Use cuda for NVIDIA GPU, cpu for CPU")
    parser.add_argument(
        "--compute-type",
        default="auto",
        choices=["auto", "float16", "int8_float16", "int8", "float32"],
        help="float16 is best for RTX GPUs; int8 is safer on CPU/low VRAM",
    )
    parser.add_argument("--beam-size", default=5, type=int, help="Higher can improve quality but is slower")
    parser.add_argument("--diagnose-gpu", action="store_true", help="Print CUDA/NVIDIA diagnostics and exit")
    parser.add_argument("--download-model", action="store_true", help="Download/cache the selected model and exit")
    parser.add_argument("--title", default="", help="Course name, helps with the names and terms of the subject")
    parser.add_argument("--terms", default="", help="Terms of the course, separated by commas")
    parser.add_argument(
        "--debug-report",
        type=Path,
        default=None,
        help="Write a JSON debug report to this path and exit unless an input transcription is requested",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    # Output redirected to a file uses the Windows ANSI code page. Without this,
    # one Hebrew line that does not fit in it aborts the whole transcription.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    try:
        return _run(argv)
    except KeyboardInterrupt:
        print("Stopped.", file=sys.stderr)
        return 130
    except (RuntimeError, OSError, ValueError) as exc:
        print(f"\nerror: {exc}", file=sys.stderr)
        return 1


def _run(argv: list[str] | None) -> int:
    args = build_parser().parse_args(argv)

    if args.diagnose_gpu:
        print("CUDA/GPU diagnostics:")
        for line in collect_cuda_diagnostics():
            print("  " + line)
        return 0
    if args.download_model:
        path = download_model(choose_model(args.model, language=args.language, gpu=args.device != "cpu"), progress=lambda message: print(message, flush=True))
        print(f"model_cache: {path}")
        return 0
    if args.debug_report and args.input is None:
        path = write_debug_report(
            args.debug_report,
            settings={
                "model": args.model,
                "language": args.language,
                "device": args.device,
                "compute_type": args.compute_type,
                "beam_size": args.beam_size,
            },
        )
        print(f"debug_report: {path}")
        return 0
    if args.input is None:
        build_parser().error("input is required unless --diagnose-gpu, --download-model or --debug-report is used")

    def log(message: str) -> None:
        print(message, flush=True)

    if args.debug_report:
        path = write_debug_report(
            args.debug_report,
            input_path=args.input,
            output_dir=args.out,
            settings={
                "model": args.model,
                "language": args.language,
                "device": args.device,
                "compute_type": args.compute_type,
                "beam_size": args.beam_size,
            },
        )
        print(f"debug_report: {path}")

    result = transcribe_file(
        input_path=args.input,
        output_dir=args.out,
        model_name=args.model,
        language=args.language,
        device=args.device,
        compute_type=args.compute_type,
        beam_size=args.beam_size,
        progress=log,
        title=args.title,
        terms=args.terms.split(","),
    )
    for kind, path in result.paths.items():
        print(f"{kind}: {path}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
