# Third-party code

Each folder is an unchanged copy, with its own licence file and the exact version.

## pdfjs

Mozilla's PDF.js, the official `pdfjs-dist` 6.5.438 from the npm registry, Apache License 2.0
(`pdfjs/LICENSE`). Reads the text of PDF files, on this computer.

Taken from `legacy/build/`: `pdf.min.mjs` and `pdf.worker.min.mjs`. Left out: the viewer, fonts,
character maps, image decoders and the sandbox, which are not needed for text.

To check: `npm pack pdfjs-dist@6.5.438`, integrity
`sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`.
