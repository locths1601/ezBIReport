# ezBIReport partner integration guide

Partner-facing guide to the ezBIReport API v1 (the product called DRP in code and internal docs), in English and
Vietnamese, as Word and PDF:

| File | Language |
|---|---|
| `ezBIReport-Partner-Integration-Guide-EN.docx` / `.pdf` | English |
| `ezBIReport-Huong-dan-tich-hop-doi-tac-VI.docx` / `.pdf` | Vietnamese |

It covers client credentials, scopes, embed links (iframe), the React SDK (including its language option), the data
API (datasets, queries, report data, export), public links, errors, limits and a go-live checklist.
Administration routes are out of scope.

Version 1.1 (30 November 2026): renamed to ezBIReport; SDK language and number formats (5.6); what a permanently
deleted report or dataset does to embeds and public links (4.6, 7). API routes and package names (`@drp/…`) are
unchanged.

## Updating

The text lives in `source/content.cjs` (both languages side by side); `source/build.cjs` lays it
out. Facts come from `contracts/openapi.v1.yaml`, `contracts/*.schema.json`, `docs/AUTH.md` and
`docs/EMBEDDING_SDK.md`. Update the guide when those change. Prose says "ezBIReport"; code samples
keep real identifiers (`@drp/react-sdk`, `drpl_` link prefix).

1. Install `docx@9` in a temporary folder (not in this repo), then from this folder:
   `NODE_PATH=<temp>/node_modules node source/build.cjs .`
2. `powershell -File source/export-pdf.ps1 -Folder <this folder>` (needs Microsoft Word). It
   fills in the table of contents, writes the PDFs and sets "last modified by" to "ezBIReport team".
   It processes every `.docx` in the folder, so keep only the current files here.
3. Read the PDFs before sending. Never put real host names, client IDs, secrets, tokens or
   customer names in the source.
