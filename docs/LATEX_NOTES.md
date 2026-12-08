# PaperThink LaTeX parser — design notes

Owner: latex-core. Authoritative interface: `docs/CONTRACT.md` §3.
Entry point: `paperread-plugin/lib/host/latex/index.js` → `parseDocument({root, relPath, readFile?}) -> Promise<Doc>`.
KaTeX wrapper: `paperread-plugin/lib/host/katex.js` → `renderMath(tex, {display, macros}) -> {html, ok, error}`.

## Files

| file | responsibility |
| --- | --- |
| `index.js` | orchestration: source loading, `\input` expansion, preamble split, body scanner, sections/blocks, bibliography assembly, ref/cite resolution, stats/hash |
| `util.js` | balanced-group readers, env-end scanning, top-level splitting, `LineMap` |
| `macros.js` | preamble scan (class, metadata, `\newcommand`/`\def`/`\DeclareMathOperator`, `\newtheorem`, `\graphicspath`, `\bibliography`, `\bibliographystyle`), textual macro expansion |
| `inline.js` | paragraph-level TeX → `Inline[]` (math, refs, cites, formatting, links, footnotes, images, escapes) |
| `envs.js` | block environments: math, lists, figure, table/tabular, theorem-like/proof, algorithm/algorithmic, code, bibliography, abstract, quote/center/minipage, raw fallback |
| `numbering.js` | LaTeX counters: section/chapter vs article levels, appendix letters, equations, figures/tables, algorithms, theorem counters |
| `sentences.js` | sentence splitting, `r0/r1` ranges, `⟦M/R/C/I n⟧` placeholders |
| `math.js` | deferred KaTeX pass (after labels are known) |
| `bib.js` | BibTeX subset parser + readable reference rendering |
| `auxfile.js` | `.aux` `\newlabel`/`\bibcite`/`\@input` parser and `.bbl` `\bibitem` fallback parser |

## Pipeline

1. Read the main `.tex`; strip `%` comments per file **before** anything else (a comment also
   swallows its newline, like TeX; verbatim/lstlisting/minted payload lines are left untouched).
2. Recursively inline `\input`/`\include`/`\subfile` with a cycle guard and a depth limit.
   Paths resolve relative to the including file and the project root; `.tex` may be omitted.
   The SHA-1 `doc.hash` covers the concatenation of all raw source files.
3. Split at `\begin{document}`/`\end{document}` and scan the preamble (class, title/author/date,
   `\maketitle`, user macros, `\newtheorem`, `\graphicspath`, bibliography options).
4. Expand user macros textually, line by line (bounded depth/size), then scan the body:
   sections, environments, display math and paragraphs, tracking `file`/`line` via a line map.
   Blank source lines are preserved as empty line-map entries so `\n\n` paragraph separation
   (and blank lines around `\input`-only lines) survives include expansion.
5. Load the compiled `<main>.aux` registry (following `\@input{...aux}`; falls back to `*.aux` in
   the project root) and `<main>.bbl` for cross-reference/citation fallback.
6. Assemble the bibliography (read `.bib` files when `\bibliography` is used; `.bbl` fallback for
   missing entries) and number entries by aux `\bibcite` when available, else first citation appearance.
7. Resolve `\ref`/`\eqref`/citations, then render every math node with KaTeX (deferred so
   `\eqref` inside math can be resolved), and compute `stats`.

The parser never throws for malformed input: per-environment and per-paragraph failures are caught,
unsupported environments become `{t:'raw'}` blocks, and the problem is appended to `doc.warnings`.
Only an unreadable main file throws (coded `TEX_NOT_FOUND`) so the RPC layer can report it.

## Numbering model

- Class in `{report, book, memoir, scrreprt, …}` (or any `\chapter`) ⇒ `usesChapter`.
  Chapter-level: chapter=1, section=2, subsection=3, subsubsection=4, paragraph=5, subparagraph=6.
  Article-level: section=1, subsection=2, subsubsection=3, paragraph=4, subparagraph=5.
- Section numbers accumulate across levels (`2.1.3`); `\appendix` resets the top counter and
  switches to letters (`A`, `A.1`). Starred headings and headings deeper than `secnumdepth` get
  `number=null`. Paragraph and subparagraph headings remain in the section tree.
- Equations: one global counter; numbered envs (`equation`, `align`, `gather`, `multline`,
  `eqnarray`, `alignat`, `flalign`) increment per line; `\nonumber`/`\notag`/starred skip;
  `\tag{x}` overrides `numberText` (the counter still advances — a documented simplification);
  `\[ \]`, `$$ $$`, `equation*`, `displaymath`, `math` are unnumbered. `\label` attaches to the
  current line number; `\eqref` renders `(n)`, `\ref`/`\autoref`/`\cref` render `n`.
- Figures/tables: one counter each, incremented only when a `\caption` exists; `\label` after
  the caption registers the number (`numberText` string, `number` numeric).
- Algorithms: one global counter incremented by every non-starred `algorithm` environment
  (`{t:'algorithm', numberText}`); `\label` registers `kind:'algorithm'` so `\ref{alg:...}` renders
  the algorithm number.
- Theorem-like environments: counter per environment name (or per shared counter from
  `\newtheorem{lem}[theorem]{Lemma}`), reset at every level-1 heading, numbered
  `<top-section>.<n>` (plain `<n>` before the first section). `proof` is unnumbered with `qed:true`.
- All labels live in `doc.labels[label] = {kind, number, targetId}`; unresolved refs become `??`
  plus a warning. Duplicate labels warn.

## Sentence splitting and placeholders

`sentences.js` rebuilds each block's `runs` so sentence boundaries fall on run boundaries:

- `sentence.r0..r1` are inclusive indices into the owning `runs` array (`p.runs`, `item.runs`,
  `runs` of `heading`, `captionRuns` of figure/table).
- `sentence.text` is the trimmed plain text; non-text inline nodes become placeholders numbered
  per sentence: `⟦M0⟧` math, `⟦R0⟧` ref, `⟦C0⟧` cite, `⟦I0⟧` img/footnote/line-break.
  This is exactly what the translation layer reproduces from runs.
- Boundaries are detected only in top-level text runs (`[.!?]` + whitespace + capital/opening,
  abbreviation list for `Fig.`/`e.g.`/`et al.`/…, no boundary at the end of a text run because a
  following inline node may continue the sentence). Styled nodes (`emph`, `strong`, …) are atomic
  for boundary purposes but contribute their flattened text; a boundary inside such a node is not
  split — a documented simplification.
- Code/raw blocks have no runs and no sentences.

## Bibliography

Two supported styles, unified into `doc.bib = {items:[{key, number, runs}], style}`:

- `thebibliography` + `\bibitem` — parsed inline; items are numbered by first citation appearance
  (remaining uncited items keep their display order), and every `{t:'bibliography'}` block is
  re-filled with the final ordered list.
- `\bibliography{refs1,refs2}` (and `\addbibresource`) — the `.bib` files are read from the project
  root (or the main file's directory), parsed (BibTeX subset), rendered into readable inline runs
  from author/title/journal/booktitle/publisher/year/volume/pages, and numbered by first citation
  appearance. Only cited entries are listed, like BibTeX. Missing files, duplicate entries and
  unknown citation keys produce warnings; unknown keys render `[??]`.
- Numbers from the compiled `.aux` `\bibcite` entries are authoritative when present (they match the
  PDF); remaining keys are numbered by first appearance while skipping reserved numbers. Entries
  missing from `.bib` fall back to `.bbl` `\bibitem` text and aux numbers, so citations render `[n]`
  instead of `[??]` whenever the project ships a compiled bibliography.

## Frontmatter (elsarticle and friends)

`\begin{frontmatter}...\end{frontmatter}` is parsed as metadata instead of an unsupported
environment. Inside it (and as top-level commands outside it) the parser recognises
`\title`, `\author[key]{name}`, `\affiliation[key]{organization={...},city={...},country={...}}`,
`\date`, `\journal`, `\keywords`, `\begin{abstract}`, `\begin{keyword}...\sep...\end{keyword}`,
plus elsarticle note commands (`\cortext`, `\fntext`, `\tnotetext`, …) which are dropped.
`\sep` is converted to a comma when building keyword runs. The resulting meta shape is the contract
shape plus ROUND-2 extras used by the client:

```
meta.title      Inline[]                  // parsed inline runs
meta.author     Inline[]                  // names joined with ", "
meta.date       Inline[]
meta.keywords   Inline[] | null
meta.abstract   { titleRuns:Inline[], blocks:Block[] } | null
meta.journal    Inline[]                                     // extra
meta.authors    [{ name:Inline[], affiliationKeys:string[], affiliations:Inline[][] }]  // extra
meta.affiliations Inline[][]                                 // extra (one readable line per affiliation)
```

## Algorithms

`\begin{algorithm}` (`algorithm*` = unnumbered) parses `\caption`/`\label`, looks for a nested
`algorithmic`/`algorithmicx`/`algpseudocode`/`algorithmic2e`/`algorithm2e` environment (optional
`[1]` line numbers are skipped) and emits:

```
{ t:'algorithm', id, sectionId, file, line, numberText, captionRuns, captionSentences,
  label, steps:[{ indent, keyword, runs, sentences }] }
```

Steps are indentation-aware: `\State`/`\Statex` are plain steps, `\If`/`\For`/`\While`/`\Repeat`/
`\Loop`/`\Function`/`\Procedure` open a block (`indent` 0-based, children +1, `\End...` dedents),
`\Else`/`\ElsIf` are dedented, `\Require`/`\Ensure` (and algorithm2e `\KwIn`/`\KwOut`) map to
keyword `Input`/`Output`, `\Return`/`\KwRet` to `return`, and `\Comment`/`\tcp` become a trailing
`{k:'raw', v:' // …'}` run on the step. Braced bodies (`\For{cond}{body}`) are expanded recursively
in algorithm2e mode. Inline math/refs/cites inside step text stay normal runs; per-step
`sentences` are produced with the usual placeholder rules.

## Aux / bbl fallback

Compiled papers carry authoritative cross-reference data. Before reference resolution the parser:

- reads `<main>.aux`, follows `\@input{...aux}` recursively, and (when the main aux is absent)
  merges every `*.aux` in the project root;
- parses `\newlabel{key}{{number}{page}{}{anchor.kind}{}}` into an aux label registry. Parser-found
  labels win; aux-only labels are added as `{kind, number, targetId:'', source:'aux'}` so `\ref`
  renders the number and `\eqref` uses parentheses for `equation` anchors instead of `??`;
- reads `<main>.bbl` (or a root `*.bbl`) `\bibitem` entries as reference-text fallback, and uses aux
  `\bibcite{key}{{n}...}` numbers as authoritative citation numbers when present (remaining keys
  keep first-appearance numbering while skipping reserved numbers). Missing `.bib` entries therefore
  resolve to `[n]` instead of `[??]` when a compiled aux/bbl exists.

## Math rendering

Math nodes are created during parsing with `html:''` / `tex` and rendered in a final pass by
`renderMath(tex, {display, macros})` using the vendored KaTeX ESM build with
`throwOnError:false, strict:false, trust:true, output:'html'`. Before rendering,
`\eqref`/`\ref` are resolved to `\text{(n)}`, and `\label`, `\nonumber`, `\notag`, `\tag`,
`\intertext`, `\allowdisplaybreaks`, `\vspace` are stripped; `\hspace` becomes `\kern`.
Alignment tabs (`&`) are removed from align-family lines before rendering (so `a &= b` renders
as a display equation) while nested `array`/`cases` blocks keep their own `&`/`\\`.
A formula that KaTeX rejects still emits KaTeX error markup, reports `ok:false`, and only adds a
warning.

## Images

`\includegraphics[opts]{path}` (and figure bodies) resolve against the project root, the main
file's directory and `\graphicspath` entries, trying common extensions (`.png/.jpg/.jpeg/.gif/.webp/.svg/.pdf`).
The node keeps `src = projectAssetUrl(root, relPath)` (`/paperread/assets/project?...`),
`alt = basename` and `width` converted from `width=0.8\textwidth|.8\linewidth` (`80%`) or a dimension.
If no file is found, the parser warns once; a figure whose images are all missing keeps
`images: []` (it still gets a number/caption) and inline images keep the declared URL as fallback.

When the resolved file is a PDF, the node additionally carries `pdfRel` (project-relative PDF path,
e.g. `figures/fig1.pdf`) and `src` is the raw PDF asset URL; the host
`lib/host/figures.js` pipeline (`materializeDocumentImages`, called from `rpc.loadDocument`)
then swaps `src` for a PNG sibling or a cached `pdftoppm` rendering and sets `pdfHref`/`converted`.
The parser itself never converts or writes files.

## Fallback policy / known limitations

- Unsupported environments → `{t:'raw', env, text}` muted block (no exception); unknown inline
  commands are dropped with their arguments.
- `.tex` fragments without `\begin{document}` parse as body with a warning.
- `\input` inside a macro body is expanded while inlining includes (rare; textual pre-expansion).
- Macro expansion is textual, not TeX-expansion-faithful (no catcodes/`\edef`/conditionals);
  multi-line `\newcommand` definitions are only recognised on one logical line.
- `\intertext{...}` content inside math is dropped (best effort).
- `\verb|...|` is not specially handled (its `%` can confuse comment stripping).
- Table `head` is detected heuristically: first row is a header only when a rule
  (`\hline`/`\midrule`) separates it from the body; `\multicolumn`/`\multirow` wrappers are
  flattened to their content.
- `\autoref`/`\cref` render only the number (contract §3), not “Section 2.1”.
- `\part` becomes a `{t:'heading', level:0}` block (unnumbered); `math`/`displaymath` environment
  bodies are rendered as display blocks.
- `\includeonly` is ignored; `\subfile` is treated like `\input`; no `\import` support.
- Image files are not transcoded by the parser; resolved PDFs only carry `pdfRel`, and conversion is
  the host `figures.js` pipeline's job (missing files warn and are dropped from figure `images`).
- `.bib` support covers common entry types and braced/quoted values; BibTeX `@string` macros are
  resolved best-effort; crossref and style-dependent sorting are not implemented.
- Frontmatter metadata is limited to the recognised commands (`\title`, `\author`, `\affiliation`,
  `\date`, `\journal`, `\keywords`, abstract/keyword envs, note commands dropped); arbitrary custom
  frontmatter commands are ignored rather than rendered.
- Algorithm parsing understands the algpseudocode command set (and a best-effort brace-body
  algorithm2e mode); arbitrary custom pseudocode macros are treated as text, and nested
  algorithm-in-algorithm is not supported.
- Aux fallback uses the `.aux` as-is: if it is stale relative to the `.tex`, aux-only numbers may not
  match a fresh compile. Parser-found labels always win over aux labels.

## Tests

`node paperread-plugin/tools/test-latex.mjs` parses `fixtures/paper-a` (realistic control-science
paper with macros, abstract, `\input`/`\include` chapters, numbered + starred sections, appendix,
equation/align/`\[...\]` math, figure + PNG image, booktabs table, theorem/lemma/definition/
assumption/proof, itemize/enumerate/description, verbatim/lstlisting, footnotes, links,
`\bibliography` + `.bib`) and asserts the contract model (numbering, labels/refs/cites, sentence
ranges/placeholders, captions, stats, hash determinism, zero warnings), then parses
`fixtures/paper-c` (elsarticle frontmatter with two authors/affiliations/abstract/keywords,
algorithm + algpseudocode with nested if/while and a `\Comment`, aux-only `\ref`/`\eqref` labels via
`\@input` sub-aux, aux `\bibcite` + `.bbl` fallback reference, PDF figure) and asserts the ROUND-2
extensions (frontmatter meta shape, no raw fallback, algorithm numbering/steps/ref, aux/bbl
resolution, `pdfRel`). It also runs KaTeX wrapper unit checks, BibTeX/aux parser checks, and
paragraph-split/include-line/aux-root-scan/bbl-fallback/algorithm2e/metadata-outside-frontmatter/
malformed/unsupported/recursive/cycle/citation-order/chapter-class/`\tag`/nested-list/fragment/
missing-file scenarios in temp projects. It prints a stats summary and `ALL PASS`.
