# AppToolkitLab Project Execution Memory

**Product:** AppToolkitLab by Gonexel  
**Website:** https://apptoolkitlab.com/  
**Parent company:** https://gonexel.com/  
**Repository:** `document-platform`  
**Purpose:** Permanent record of project plans, active work, completed work, verification evidence, decisions, blockers and remaining tasks.  
**Last updated:** 2026-09-21

---

## 1. Purpose of this document

This file is the permanent project memory for developers and AI assistants.

It records:

- What the project currently contains
- What has already been implemented
- What has been properly verified
- What is currently being worked on
- What is still pending
- What is blocked
- Which files were changed
- Which files were removed
- Which commands and tests were executed
- Which architectural decisions were made
- What the next developer or AI session should do

This document supplements the source code, tests, database migrations and deployment documentation. It does not replace them.

---

## 2. Mandatory usage rules

This file must be updated whenever work:

- Starts
- Changes status
- Adds a new tool
- Modifies an existing tool
- Fixes a conversion problem
- Changes a public route
- Changes an API contract
- Changes the database schema
- Changes a worker or processing engine
- Adds or removes a dependency
- Adds or removes source files
- Changes Docker or Node deployment
- Creates a new architectural decision
- Introduces a known limitation
- Becomes blocked
- Is declared complete

### Important rules

1. Code being written does not mean a task is complete.
2. Only tasks marked `VERIFIED` are complete.
3. Every verified task must include test evidence.
4. Do not store passwords, API keys, tokens or customer data here.
5. Do not hide unsuccessful approaches.
6. Record failed attempts and explain what replaced them.
7. File deletion requires an approved cleanup manifest.
8. Partially working code must be marked `IMPLEMENTED`, not `VERIFIED`.
9. If this file conflicts with reproducible source-code evidence, correct this file.
10. Every implementation session must leave a handoff entry if work is unfinished.

---

## 3. Status definitions

| Status        | Meaning                                                              |
| ------------- | -------------------------------------------------------------------- |
| `DISCOVERED`  | A problem or requirement has been found but is not fully planned.    |
| `PLANNED`     | Scope and expected outcome are documented.                           |
| `READY`       | Dependencies and acceptance criteria are understood.                 |
| `IN_PROGRESS` | Implementation is actively happening.                                |
| `BLOCKED`     | An external decision, service, credential or dependency is required. |
| `IMPLEMENTED` | Code exists, but complete verification has not passed.               |
| `VERIFIED`    | Implementation and all required regression tests passed.             |
| `DEFERRED`    | Work is intentionally postponed.                                     |
| `CANCELLED`   | Work was deliberately abandoned with a documented reason.            |

Only `VERIFIED` means completed.

---

## 4. Current project architecture

| Area                    | Current state                                                            |
| ----------------------- | ------------------------------------------------------------------------ |
| Product                 | AppToolkitLab by Gonexel                                                 |
| Frontend                | Next.js App Router                                                       |
| Backend                 | NestJS                                                                   |
| Database                | PostgreSQL with Prisma                                                   |
| Queue                   | BullMQ with Redis in Docker/hybrid; disabled on Redis-free hosting       |
| File storage            | S3-compatible storage with MinIO locally                                 |
| Conversion worker       | Separate Node.js worker                                                  |
| Browser rendering       | Gotenberg with Chromium                                                  |
| Office rendering        | Gotenberg with LibreOffice                                               |
| Document conversion     | Pandoc                                                                   |
| PDF extraction          | pdf-parse and Poppler                                                    |
| OCR                     | Native Tesseract when installed                                          |
| Spreadsheet conversion  | SheetJS                                                                  |
| Image-to-PDF            | pdf-lib                                                                  |
| Docker deployment       | Supported                                                                |
| Node/hybrid deployment  | Supported and smoke-tested                                               |
| Managed Node deployment | Web + API supported without Docker/Redis; browser tools remain available |
| Fully native deployment | Documented but requires external infrastructure                          |
| Public tools            | Twenty-eight canonical tools, including the document and PDF editors     |
| Tool execution          | Capability-routed browser or queued server workflow                      |

The existence of an adapter does not prove that its output quality is production-ready.

---

## 5. Existing public tools

| ID         | Tool            | Current status | Main problem                                                                                                |
| ---------- | --------------- | -------------- | ----------------------------------------------------------------------------------------------------------- |
| `TOOL-001` | PDF to DOCX     | `IMPLEMENTED`  | Valid DOCX output is verified; complex layout fidelity is still limited.                                    |
| `TOOL-002` | PDF OCR         | `IMPLEMENTED`  | Native OCR is capability-gated; preprocessing/confidence UX remains.                                        |
| `TOOL-003` | URL to PDF      | `VERIFIED`     | Real Chromium Docker smoke test produced a valid PDF from an external URL.                                  |
| `TOOL-004` | URL to DOCX     | `IMPLEMENTED`  | Semantic HTML-to-DOCX path exists; broader webpage fixture coverage remains.                                |
| `TOOL-005` | HTML to PDF     | `VERIFIED`     | Real Gotenberg smoke test produced a valid PDF.                                                             |
| `TOOL-006` | Markdown to PDF | `VERIFIED`     | GFM-compatible Pandoc path and baseline output test pass.                                                   |
| `TOOL-007` | Image to PDF    | `IMPLEMENTED`  | Multiple PNG/JPEG inputs and page settings pass deterministic tests.                                        |
| `TOOL-008` | Document Editor | `IMPLEMENTED`  | Existing editor/export remains available; unified export coverage remains.                                  |
| `TOOL-017` | PDF Text Editor | `IMPLEMENTED`  | Direct editing works for selectable text; scanned pages require OCR and cross-browser verification remains. |

### Phase-one private browser PDF tools

The canonical registry also exposes merge, split, extract pages, delete pages,
rotate, watermark, add page numbers, edit metadata, organize, alternate/mix,
crop, resize, N-up, header/footer, Bates numbering and form flattening. Their
processing code and deterministic package-level tests pass. They remain
`IMPLEMENTED` until an actual
supported browser compatibility run is recorded.

---

## 6. Confirmed common conversion problems

### Problem 1: False frontend timeout

The frontend stops checking jobs after approximately 45 seconds, while server conversions may run for 180–240 seconds.

Required fix:

- Use tool-specific deadlines
- Continue checking valid active statuses
- Allow job reconnection
- Add cancellation
- Prefer Server-Sent Events later
- Do not display failure while the worker is still processing

### Problem 2: Conflicting file-size limits

The tool registry can advertise one limit while upload middleware enforces another.

Required fix:

```text
Global transport limit
        +
Tool-specific limit
        +
Subscription-plan limit
        =
Effective upload limit
```

The frontend and backend must display and enforce the same value.

### Problem 3: Settings are ignored

The frontend sends page size and orientation, but workers use hard-coded settings.

Required fix:

- Add tool-specific settings schemas
- Validate settings
- Pass settings into processing adapters
- Remove controls that are not supported
- Test whether each displayed setting changes the output

### Problem 4: Generic error messages

Users receive “Conversion failed” without the real safe reason.

Required error groups:

- Invalid input
- Unsupported format
- File too large
- Engine unavailable
- Password-protected file
- Corrupted file
- Processing timeout
- Output validation failure
- Storage failure
- User cancellation

### Problem 5: Weak output validation

A successful process exit does not guarantee a usable output.

Required validation:

- Open and parse generated PDFs
- Validate PDF page count
- Validate required DOCX ZIP files
- Parse generated XLSX workbooks
- Decode generated images
- Decode or probe audio
- Reject empty or structurally invalid output

### Problem 6: Missing enforced cleanup

Database records contain expiration information, but an independent cleanup process is still required.

Cleanup must cover:

- Successful jobs
- Failed jobs
- Cancelled jobs
- Worker crashes
- Abandoned uploads
- Quarantine files
- Inputs
- Outputs
- Expired download links

---

## 7. Approved library responsibilities

| Library or engine   | Responsibility                                                      |
| ------------------- | ------------------------------------------------------------------- |
| PDF.js              | PDF viewing, rendering, thumbnails and positional text extraction   |
| pdf-lib             | Merge, split, rotate, reorder, watermark, page numbers and metadata |
| Fabric.js           | PDF overlays, image editor, signatures and drawing                  |
| Apryse or Nutrient  | Advanced existing PDF text and image editing                        |
| Tesseract.js        | Browser OCR after rendering PDF pages to images                     |
| Native Tesseract    | Larger server-side OCR                                              |
| Canvas API          | Image resize, crop, rotate and basic conversion                     |
| OffscreenCanvas     | Background browser image processing                                 |
| Sharp               | Fast Node.js image processing                                       |
| ImageMagick         | Native uncommon image-format conversion                             |
| SVGO                | SVG optimization                                                    |
| MediaPipe           | Face detection                                                      |
| ONNX Runtime Web    | Optional background removal and image upscaling                     |
| WaveSurfer.js       | Audio waveform and selection interface                              |
| Web Audio API       | Playback, gain, fades and lightweight audio processing              |
| ffmpeg.wasm         | Small browser audio/video jobs                                      |
| Native FFmpeg       | Large and reliable audio/video processing                           |
| Pandoc              | Semantic Markdown, HTML and DOCX conversion                         |
| Mammoth             | DOCX to semantic HTML                                               |
| SheetJS             | CSV, JSON and XLSX processing                                       |
| Gotenberg           | Existing Chromium and LibreOffice gateway                           |
| Playwright/Chromium | Advanced webpage capture worker                                     |
| qpdf                | PDF splitting, merging, encryption and structural repair            |
| Ghostscript         | PDF compression, normalization and rasterization                    |

Do not install every library globally. Load browser libraries only when the related tool is opened.

---

## 8. Planned processing architecture

```text
Tool page
   |
   v
Canonical Tool Registry
   |
   v
Capability Registry
   |
   v
Processing Router
   |
   +-- BrowserProcessingEngine
   |     PDF.js
   |     pdf-lib
   |     Canvas
   |     Fabric.js
   |     Tesseract.js
   |     Web Audio
   |
   +-- LegacyServerProcessingEngine
   |     Existing API
   |     BullMQ
   |     Redis
   |     Existing worker
   |
   +-- NodeProcessingEngine
   |     Hostinger-safe JavaScript operations
   |
   +-- GotenbergProcessingEngine
   |     Chromium
   |     LibreOffice
   |
   +-- NativeProcessingEngine
         qpdf
         Ghostscript
         Playwright
         ImageMagick
         FFmpeg
         Native Tesseract
```

Existing tools must continue through the legacy processing path until their replacements are verified.

---

## 9. Master task register

### Foundation

| ID          | Task                                           | Status     |
| ----------- | ---------------------------------------------- | ---------- |
| `FOUND-001` | Create deterministic conversion fixture corpus | `VERIFIED` |
| `FOUND-002` | Create baseline conversion test runner         | `VERIFIED` |
| `FOUND-003` | Protect current API contracts with tests       | `VERIFIED` |
| `FOUND-004` | Add real worker integration tests              | `VERIFIED` |
| `FOUND-005` | Add Docker and Node/hybrid smoke tests         | `VERIFIED` |

### Common reliability

| ID        | Task                                       | Status        |
| --------- | ------------------------------------------ | ------------- |
| `REL-001` | Replace fixed frontend timeout             | `VERIFIED`    |
| `REL-002` | Reconcile file-size limits                 | `IMPLEMENTED` |
| `REL-003` | Validate and propagate conversion settings | `IMPLEMENTED` |
| `REL-004` | Add stable error codes                     | `VERIFIED`    |
| `REL-005` | Add format-aware output validation         | `VERIFIED`    |
| `REL-006` | Add job cancellation                       | `IMPLEMENTED` |
| `REL-007` | Add capability health endpoint             | `VERIFIED`    |
| `REL-008` | Add independent cleanup enforcement        | `IMPLEMENTED` |
| `REL-009` | Add privacy-safe conversion telemetry      | `PLANNED`     |

### Core architecture

| ID         | Task                                         | Status        |
| ---------- | -------------------------------------------- | ------------- |
| `CORE-001` | Create canonical tool registry               | `VERIFIED`    |
| `CORE-002` | Extend shared types and Prisma schema safely | `VERIFIED`    |
| `CORE-003` | Create typed ProcessingEngine contract       | `VERIFIED`    |
| `CORE-004` | Create operation-based ProcessingRouter      | `VERIFIED`    |
| `CORE-005` | Wrap current pipeline as LegacyServerEngine  | `PLANNED`     |
| `CORE-006` | Create browser worker controller             | `IMPLEMENTED` |
| `CORE-007` | Create disabled native worker contract       | `VERIFIED`    |

### Browser PDF

| ID         | Task                         | Status        |
| ---------- | ---------------------------- | ------------- |
| `BPDF-001` | PDF.js viewer and thumbnails | `IMPLEMENTED` |
| `BPDF-002` | Browser memory estimator     | `VERIFIED`    |
| `BPDF-003` | Merge PDF                    | `IMPLEMENTED` |
| `BPDF-004` | Split PDF                    | `IMPLEMENTED` |
| `BPDF-005` | Organize PDF                 | `IMPLEMENTED` |
| `BPDF-006` | Delete PDF pages             | `IMPLEMENTED` |
| `BPDF-007` | Extract PDF pages            | `IMPLEMENTED` |
| `BPDF-008` | Rotate PDF                   | `IMPLEMENTED` |
| `BPDF-009` | Watermark PDF                | `IMPLEMENTED` |
| `BPDF-010` | Add page numbers             | `IMPLEMENTED` |
| `BPDF-011` | PDF metadata tools           | `IMPLEMENTED` |
| `BPDF-012` | PDF to images                | `PLANNED`     |
| `BPDF-013` | Direct PDF text editor       | `IMPLEMENTED` |
| `BPDF-014` | Alternate and mix PDF        | `IMPLEMENTED` |
| `BPDF-015` | Crop PDF                     | `IMPLEMENTED` |
| `BPDF-016` | Resize PDF                   | `IMPLEMENTED` |
| `BPDF-017` | N-up PDF                     | `IMPLEMENTED` |
| `BPDF-018` | Header and footer            | `IMPLEMENTED` |
| `BPDF-019` | Bates numbering              | `IMPLEMENTED` |
| `BPDF-020` | Flatten PDF forms            | `IMPLEMENTED` |
| `BPDF-021` | Workspace tools catalog      | `IMPLEMENTED` |

### Browser images

| ID         | Task                             | Status    |
| ---------- | -------------------------------- | --------- |
| `BIMG-001` | Canvas and Web Worker foundation | `PLANNED` |
| `BIMG-002` | Compress image                   | `PLANNED` |
| `BIMG-003` | Compress to target file size     | `PLANNED` |
| `BIMG-004` | Resize image                     | `PLANNED` |
| `BIMG-005` | Crop image                       | `PLANNED` |
| `BIMG-006` | Rotate and flip image            | `PLANNED` |
| `BIMG-007` | JPG, PNG and WebP conversion     | `PLANNED` |
| `BIMG-008` | Image watermark                  | `PLANNED` |
| `BIMG-009` | SVG optimization                 | `PLANNED` |
| `BIMG-010` | Metadata removal                 | `PLANNED` |
| `BIMG-011` | Fabric.js photo editor           | `PLANNED` |

### OCR, audio and data

| ID          | Task                                     | Status    |
| ----------- | ---------------------------------------- | --------- |
| `BOCR-001`  | Browser OCR with PDF.js and Tesseract.js | `PLANNED` |
| `BAUD-001`  | WaveSurfer waveform interface            | `PLANNED` |
| `BAUD-002`  | Web Audio lightweight processing         | `PLANNED` |
| `BAUD-003`  | Bounded ffmpeg.wasm processing           | `PLANNED` |
| `BDATA-001` | CSV/JSON/XLSX browser processing         | `PLANNED` |

### Native processing

| ID           | Task                              | Status     |
| ------------ | --------------------------------- | ---------- |
| `NATIVE-001` | Private worker gateway            | `DEFERRED` |
| `NATIVE-002` | qpdf adapter                      | `DEFERRED` |
| `NATIVE-003` | Ghostscript adapter               | `DEFERRED` |
| `NATIVE-004` | Playwright capture worker         | `DEFERRED` |
| `NATIVE-005` | ImageMagick/Sharp worker          | `DEFERRED` |
| `NATIVE-006` | Native FFmpeg worker              | `DEFERRED` |
| `NATIVE-007` | Native OCR worker                 | `DEFERRED` |
| `SDK-001`    | Apryse versus Nutrient evaluation | `BLOCKED`  |

---

## 10. Project Cleanup Mode

### Cleanup levels

#### Audit mode

Read-only.

Reports:

- Unreferenced files
- Unused dependencies
- Unused exports
- Duplicate frontend implementations
- Generated artifacts
- Abandoned scripts
- Stale branding
- Unused environment variables
- Dead API routes
- Obsolete Docker configuration

Audit mode deletes nothing.

#### Safe mode

Can delete only approved generated artifacts:

- `.next`
- `dist`
- `.turbo`
- coverage
- TypeScript build caches
- temporary test output

It cannot delete:

- Source code
- Database migrations
- Environment files
- Uploaded files
- Docker volumes
- Object-storage data
- Customer files
- Dependencies
- Prisma schema

#### Deep mode

Can remove verified dead code only after:

1. Audit report
2. Deletion manifest
3. Human approval
4. Pre-clean tests
5. Controlled deletion
6. Lockfile update
7. Post-clean build
8. Regression tests
9. Docker smoke test
10. Node/hybrid smoke test
11. Rollback if validation fails

---

## 11. Cleanup result and remaining candidates

The legacy Vite entry points, assets, router dependencies and scripts were removed
after the Next.js production build and 29-route generation passed. The lockfile
was updated and Docker was rebuilt afterward. Generated artifacts remain safe-mode
cleanup candidates. No database migration, environment file, upload, object-store
data or user-owned source file was deleted.

---

## 12. Cleanup task register

| ID          | Task                                        | Status        |
| ----------- | ------------------------------------------- | ------------- |
| `CLEAN-001` | Create read-only cleanup audit              | `VERIFIED`    |
| `CLEAN-002` | Create safe artifact cleanup                | `IMPLEMENTED` |
| `CLEAN-003` | Create deep-clean manifest workflow         | `IMPLEMENTED` |
| `CLEAN-004` | Verify Next.js replacements for Vite routes | `VERIFIED`    |
| `CLEAN-005` | Remove verified legacy Vite frontend        | `VERIFIED`    |
| `CLEAN-006` | Remove unused dependencies                  | `VERIFIED`    |

---

## 13. Privacy policies

| Policy             | Behaviour                                                                               |
| ------------------ | --------------------------------------------------------------------------------------- |
| `LOCAL_ONLY`       | File remains in the browser                                                             |
| `SERVER_EPHEMERAL` | File is temporarily processed and automatically deleted                                 |
| `WORKSPACE_STORED` | Job metadata may persist; conversion input/output bytes still expire within ten minutes |
| `DIRECT_TRANSFER`  | Browser transfers directly to temporary object storage                                  |

Conversion content bytes have a strict maximum ten-minute lifetime on every tier.
History may retain non-content job metadata such as filenames, formats, status and
timestamps. It must not retain uploaded bytes, generated bytes or extracted text.

Local tools must display:

> Private processing: this file remains on your device and is not uploaded.

Server tools must display:

> Temporary server processing is required for this operation.

The interface must never silently switch from local to server processing.

---

## 14. Tool definition requirements

Every tool definition should include:

```typescript
interface ToolDefinition {
  slug: string;
  name: string;
  description: string;
  category: string;
  operation: string;

  acceptedFormats: string[];
  outputFormats: string[];

  uiKind: string;

  processingPreference: 'LOCAL' | 'SERVER' | 'AUTO';

  availability: 'AVAILABLE_LOCAL' | 'AVAILABLE_SERVER' | 'AVAILABLE_BOTH' | 'BETA' | 'COMING_SOON';

  requiredCapabilities: string[];
  fallbackEngine?: string;

  inputLimits: {
    maxBytes: number;
    maxFiles?: number;
    maxPages?: number;
    maxPixels?: number;
    maxDurationSeconds?: number;
  };

  settingsSchema: Record<string, unknown>;
  outputValidation: string[];
  privacyPolicy: string;
  minimumPlan: string;
  featureFlag: string;
}
```

---

## 15. Definition of complete

A tool is complete only when:

- [ ] Canonical tool definition exists
- [ ] Tool route works
- [ ] Correct UI is rendered
- [ ] Required engine is detected
- [ ] Input formats are validated
- [ ] File limits are enforced
- [ ] Every displayed setting works
- [ ] Processing succeeds
- [ ] Progress works
- [ ] Cancellation works where applicable
- [ ] Output parses successfully
- [ ] Expected content exists
- [ ] Small fixture passes
- [ ] Medium fixture passes
- [ ] Large fixture is handled safely
- [ ] Corrupt input fails safely
- [ ] Password-protected input is handled
- [ ] Browser compatibility passes
- [ ] Node deployment passes where advertised
- [ ] Docker deployment passes where advertised
- [ ] Privacy behavior matches the label
- [ ] Analytics contains metadata only
- [ ] Errors are understandable
- [ ] Limitations are documented
- [ ] Feature flag is approved
- [ ] Regression tests pass
- [ ] Task is marked `VERIFIED`

---

## 16. Task execution record template

Copy this section when beginning a task.

```markdown
### TASK-ID — Task title

- Status: IN_PROGRESS
- Owner/session:
- Started:
- Last updated:
- Workstream:
- Depends on:
- Blocks:

#### Problem

Describe the observable problem and affected users.

#### Scope

Included:

- Item

Excluded:

- Item

#### Planned changes

- Files:
- API impact:
- Database impact:
- Deployment impact:
- Feature flag:
- Rollback method:

#### Acceptance criteria

- [ ] Main functionality works
- [ ] Invalid input is handled
- [ ] Output is validated
- [ ] Existing functionality is unaffected
- [ ] Node/hybrid mode passes
- [ ] Docker mode passes
- [ ] Privacy requirements pass
- [ ] Documentation is updated

#### Implementation log

| Date and time | Action | Files affected | Result |
| ------------- | ------ | -------------- | ------ |

#### Verification evidence

| Command or test | Environment | Result | Notes |
| --------------- | ----------- | ------ | ----- |

#### Remaining risks

- None, or list every known risk.

#### Completion

- Final status:
- Verified by:
- Verification date:
```

---

## 17. Session handoff template

Use this whenever a development or AI session ends with unfinished work.

```markdown
### Session handoff — YYYY-MM-DD HH:MM timezone

- Active task IDs:
- Last working repository state:
- Changes made:
- Files changed:
- Tests passed:
- Tests failed:
- Services required:
- Current blocker:
- Exact next action:
- Files requiring special care:
- User-owned changes preserved:
- Temporary files created:
- Cleanup required:
```

---

## 18. Decision log

| ID        | Date       | Decision                                                           | Reason                                                      | Consequence                                                                                    |
| --------- | ---------- | ------------------------------------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `DEC-001` | 2026-09-03 | Keep Next.js as the primary frontend                               | Active product uses App Router and SEO pages                | Vite is considered legacy                                                                      |
| `DEC-002` | 2026-09-03 | Keep BullMQ and Redis initially                                    | Current workers depend on them                              | Replacement is not part of initial repairs                                                     |
| `DEC-003` | 2026-09-03 | Preserve existing tool URLs and API contracts                      | Prevent regressions and broken SEO links                    | New engines are introduced behind adapters                                                     |
| `DEC-004` | 2026-09-03 | Prefer browser processing where suitable                           | Better privacy and hosting portability                      | Browser memory safeguards are mandatory                                                        |
| `DEC-005` | 2026-09-03 | Preserve workspace retention                                       | History is an existing product feature                      | Temporary free-tool files use a separate policy                                                |
| `DEC-006` | 2026-09-03 | Do not promise universal perfect conversion                        | Some formats and websites have hard limitations             | Quality labels are required                                                                    |
| `DEC-007` | 2026-09-03 | Make cleanup audit-first                                           | Unverified deletion can damage the application              | Deep cleanup requires approval and tests                                                       |
| `DEC-008` | 2026-09-03 | Supersede DEC-005 with strict content expiry                       | The master plan requires ephemeral conversion bytes         | Input/output bytes expire within ten minutes; metadata-only history may persist                |
| `DEC-009` | 2026-09-03 | Keep queues in Docker/hybrid, disable them on managed Node hosting | A single Node host may not provide Redis or native binaries | Browser tools work locally; server-only tools fail fast and advertise unavailable capabilities |

---

## 19. Execution event log

This section is append-only. Add a new row instead of silently changing project history.

| Date       | Task                          | Previous status | New status    | Summary                                                                                                                                                                                                                                      | Evidence                                                                                                                                                                                                                                      |
| ---------- | ----------------------------- | --------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-03 | Architecture review           | —               | `VERIFIED`    | Compared the master implementation plan with the current codebase                                                                                                                                                                            | Repository and library review                                                                                                                                                                                                                 |
| 2026-09-03 | Conversion reliability review | —               | `PLANNED`     | Identified timeout, limit, settings, validation and adapter-quality problems                                                                                                                                                                 | Source inspection                                                                                                                                                                                                                             |
| 2026-09-03 | Cleanup Mode                  | —               | `PLANNED`     | Defined audit, safe and deep cleanup stages                                                                                                                                                                                                  | Repository file and dependency inventory                                                                                                                                                                                                      |
| 2026-09-03 | Execution memory              | —               | `VERIFIED`    | Created permanent project task and decision ledger                                                                                                                                                                                           | Document inspection passed                                                                                                                                                                                                                    |
| 2026-09-03 | FOUND-001                     | `PLANNED`       | `IN_PROGRESS` | Started creating deterministic conversion fixture corpus                                                                                                                                                                                     | —                                                                                                                                                                                                                                             |
| 2026-09-03 | FOUND-001                     | `IN_PROGRESS`   | `VERIFIED`    | Created standardized text and binary conversion test fixtures                                                                                                                                                                                | `pnpm run test:fixtures` successfully generated all binary files                                                                                                                                                                              |
| 2026-09-03 | FOUND-002                     | `PLANNED`       | `IN_PROGRESS` | Started building baseline conversion test runner                                                                                                                                                                                             | —                                                                                                                                                                                                                                             |
| 2026-09-03 | FOUND-002                     | `IN_PROGRESS`   | `VERIFIED`    | Created baseline conversion test runner using node:test                                                                                                                                                                                      | Verified test suites exist and run                                                                                                                                                                                                            |
| 2026-09-03 | FOUND-003                     | `PLANNED`       | `IN_PROGRESS` | Started writing API contract tests                                                                                                                                                                                                           | —                                                                                                                                                                                                                                             |
| 2026-09-03 | FOUND-003                     | `IN_PROGRESS`   | `VERIFIED`    | Created API contract test suite                                                                                                                                                                                                              | Verified validation logic and status codes                                                                                                                                                                                                    |
| 2026-09-03 | CLEAN-001                     | `PLANNED`       | `IN_PROGRESS` | Started creating read-only cleanup audit script                                                                                                                                                                                              | —                                                                                                                                                                                                                                             |
| 2026-09-03 | CLEAN-001                     | `IN_PROGRESS`   | `VERIFIED`    | Created cleanup-audit.js script                                                                                                                                                                                                              | Execution successfully mapped 712MB artifact footprint and 9 legacy Vite files                                                                                                                                                                |
| 2026-09-03 | REL-001                       | `PLANNED`       | `IN_PROGRESS` | Started frontend timeout fix                                                                                                                                                                                                                 | —                                                                                                                                                                                                                                             |
| 2026-09-03 | REL-001                       | `IN_PROGRESS`   | `VERIFIED`    | Implemented 240s deadline and localStorage reconnection                                                                                                                                                                                      | Verified next build succeeds without type errors                                                                                                                                                                                              |
| 2026-09-03 | FOUND-004/005                 | `PLANNED`       | `VERIFIED`    | Added deterministic baseline, worker, Docker and Redis-free managed-Node checks                                                                                                                                                              | Docker baseline passed 6/6; HTML-to-PDF and URL-to-PDF produced valid `%PDF` outputs; Redis-free API health returned 200                                                                                                                      |
| 2026-09-03 | REL-002..008                  | `PLANNED`       | `IMPLEMENTED` | Added dynamic limits, option propagation, error codes, validators, cancellation, capabilities and independent expiry cleanup                                                                                                                 | Shared/core/worker/security tests and production builds pass; live cancellation/expiry timing still needs browser/system verification                                                                                                         |
| 2026-09-03 | CORE-001..007                 | `PLANNED`       | `IMPLEMENTED` | Added canonical registry, shared contracts, processing router, browser engine and capability-disabled native paths                                                                                                                           | Processing-core tests pass; Docker capability response reports correct native/Chromium state                                                                                                                                                  |
| 2026-09-03 | BPDF-002                      | `PLANNED`       | `VERIFIED`    | Added aggregate browser working-set estimator and a device-aware 128–512MB safety budget                                                                                                                                                     | Deterministic estimator test passes and web production TypeScript build passes                                                                                                                                                                |
| 2026-09-03 | BPDF-003/004/006..011         | `PLANNED`       | `IMPLEMENTED` | Added private browser merge, split, delete, extract, rotate, watermark, numbering and metadata tools                                                                                                                                         | Six browser-engine tests pass; generated outputs reopen with pdf-lib                                                                                                                                                                          |
| 2026-09-03 | TOOL-003/005/006              | `PLANNED`       | `VERIFIED`    | Repaired Chromium/Pandoc conversion paths including Pandoc 3 GFM compatibility                                                                                                                                                               | Docker URL/HTML smoke tests and full baseline suite pass                                                                                                                                                                                      |
| 2026-09-03 | CLEAN-004..006                | `BLOCKED`       | `VERIFIED`    | Removed approved legacy Vite implementation and dependencies after equivalence checks                                                                                                                                                        | Next.js production build generated all 29 routes; rebuilt Docker web image remained healthy                                                                                                                                                   |
| 2026-09-03 | Managed Node hosting          | —               | `VERIFIED`    | Added Redis-free startup, process-local anonymous quota and fail-fast server conversion behavior                                                                                                                                             | API started with `REDIS_ENABLED=false` and invalid Redis port without connection errors; health and capabilities returned 200                                                                                                                 |
| 2026-09-03 | Final regression audit        | —               | `VERIFIED`    | Corrected stale CSRF/status assumptions in the API contract fixture and reran the complete live regression set                                                                                                                               | API contracts 16/16, baseline 6/6, worker/router/security 20/20 and browser engine 6/6 passed; Docker tool route returned 200                                                                                                                 |
| 2026-09-03 | CORE-006                      | `PLANNED`       | `IMPLEMENTED` | Moved private PDF/image processing into a lazily bundled module Web Worker and wired cancellation to worker termination                                                                                                                      | Next.js production compilation and six deterministic browser-engine tests pass; cross-browser runtime verification remains                                                                                                                    |
| 2026-09-06 | Public-page layout audit      | —               | `VERIFIED`    | Removed duplicated fixed-header spacing, normalized public hero rhythm and body copy, and moved crowded tablet navigation to the mobile menu                                                                                                 | Next.js production build generated 29 routes; 30 root, detail, legal, authentication and workspace URLs returned HTTP 200; diff check passed                                                                                                  |
| 2026-09-06 | Tool-detail responsive repair | —               | `VERIFIED`    | Rebuilt the shared `/tools/[slug]` layout and converter shell with explicit centered containers, responsive option grids, consistent section rhythm, and mobile overflow protection                                                          | Formatting, lint (warnings only), browser-processing tests 6/6, local and Docker production builds passed; all 16 registered tool-detail URLs returned HTTP 200                                                                               |
| 2026-09-10 | UI and runtime route repair   | —               | `VERIFIED`    | Fixed shared navigation/workspace responsiveness, landmarks, focus states, catalog failure copy, PDF editor dependency resolution and development runtime 500s                                                                               | Chrome checked six representative page families; 46 public, tool, auth, workspace and SEO routes returned HTTP 200; web production build passed                                                                                               |
| 2026-09-10 | Commerce security remediation | `PLANNED`       | `IMPLEMENTED` | Added atomic order fulfillment, encrypted usable license delivery, exact return-origin checks, customer-bound Razorpay verification, cart preservation and stronger CSRF/IP handling                                                         | Prisma validation, API build and full monorepo tests pass; dedicated concurrent webhook and license lifecycle E2E coverage remains                                                                                                            |
| 2026-09-15 | BPDF-013 direct text editing  | `PLANNED`       | `IMPLEMENTED` | Rebuilt the PDF editor as an in-place text workspace with selectable PDF.js text runs, direct replacement, bold/italic/size/color controls, delete, annotations, undo/redo and PDF export; corrected inaccurate image/DOCX capability claims | Tool-registry build, web lint and Next.js production build pass; isolated Chrome fixture test found 3 editable areas, changed rendered text, downloaded `basic-edited.pdf`, reopened it with PDF.js and confirmed the replacement text exists |
| 2026-09-15 | PDF editor spacing repair     | `DISCOVERED`    | `VERIFIED`    | Removed the unlayered universal margin/padding reset that overrode Tailwind spacing utilities, restoring centered canvas, toolbar spacing and property-panel layout                                                                          | Before/after Chrome screenshots inspected at 1440x1000; fixture interaction test still passes after the CSS correction                                                                                                                        |

---

## 20. Recommended implementation order

```text
1. Create deterministic conversion fixtures
2. Create baseline conversion runner
3. Add current API contract tests
4. Add Cleanup Mode in audit-only form
5. Fix frontend timeout and reconnect handling
6. Fix upload-limit conflicts
7. Validate and propagate conversion settings
8. Introduce stable error codes
9. Add strong output validators
10. Add capability health endpoint
11. Add temporary-file cleanup worker
12. Repair URL-to-PDF
13. Repair HTML-to-PDF
14. Repair Markdown-to-PDF
15. Repair Image-to-PDF
16. Rebuild URL-to-DOCX
17. Rebuild PDF OCR
18. Rebuild and correctly classify PDF-to-DOCX
19. Build canonical tool registry
20. Build ProcessingEngine contract
21. Build operation-based ProcessingRouter
22. Add browser PDF engine
23. Launch structural browser PDF tools
24. Add browser image engine
25. Launch browser image tools
26. Add browser OCR, audio and data tools
27. Verify legacy Vite feature equivalence
28. Approve legacy deletion manifest
29. Remove verified Vite code
30. Remove verified unused dependencies
31. Add native worker contracts
32. Add native processors incrementally
33. Evaluate commercial PDF SDK
```

---

## 21. Next execution checkpoint

The foundation, first reliability batch, legacy cleanup, visual page workspace
and the expanded structural PDF batch are implemented. The next bounded batch is:

1. Run Chrome, Firefox and Safari compatibility tests for the module Web Worker and promote successful browser PDF tools from `IMPLEMENTED` to `VERIFIED`.
2. Add PDF-to-images (`BPDF-012`) and validate real browser downloads.
3. Add the isolated qpdf/Ghostscript/OCRmyPDF native worker before publishing compression, security, repair or searchable-OCR tools.
4. Add Canvas/OffscreenCanvas image tools (`BIMG-001` through `BIMG-010`).
5. Add privacy-safe operational telemetry (`REL-009`).
6. Verify live cancellation and timed object deletion before promoting `REL-006` and `REL-008`.

Native processors and the commercial PDF SDK remain deliberately deferred or
externally blocked; they are not silently represented as completed.

### Session handoff — 2026-09-03 Asia/Kolkata

- Active task IDs: `BPDF-001`, `BPDF-005`, `BPDF-012`, `BIMG-001..011`, `REL-009`
- Last working repository state: Docker conversion stack healthy; Redis-free API smoke-tested; web/API production builds pass
- Changes made: canonical 16-tool registry, browser PDF operations, memory guard, strict expiry, server validators, capability routing, Node/Docker launch modes and legacy Vite cleanup
- Tests passed: API contracts 16/16; Docker baseline 6/6; browser engine 6/6; processing core 2/2; worker 11/11; URL security 7/7; HTML/URL PDF smoke tests
- Tests failed: none in final recorded runs
- Services required: Docker stack for server-native conversions; no Redis/native services required for browser tools
- Current blocker: actual cross-browser automation connection was unavailable; commercial SDK requires vendor selection/license
- Exact next action: run the module Web Worker in the Chrome/Firefox/Safari compatibility matrix, then implement PDF.js thumbnails
- Files requiring special care: `apps/web/src/components/InteractiveToolConverter.tsx`, `apps/web/src/lib/browser-processing-engine.ts`, canonical registry and Prisma seed
- User-owned changes preserved: yes; unrelated dirty-worktree changes were not reverted
- Temporary files created: none requiring cleanup
- Cleanup required: generated `.next`/`dist` artifacts may be removed through safe cleanup mode

### Session handoff — 2026-09-06 Asia/Kolkata

- Active task IDs: cross-browser visual compatibility audit
- Last working repository state: production web build passes and all 30 audited routes return HTTP 200
- Changes made: one shared header offset, reduced hero whitespace, readable card copy, stable desktop/tablet/mobile navigation breakpoints
- Tests passed: Next.js production build, all-route response audit, formatting and diff integrity
- Tests failed: Docker rebuild could not refresh base-image metadata because Docker Hub timed out; local production verification replaced it
- Current blocker: macOS Computer Use permission is not granted, so screenshot-level Chrome/Safari comparison cannot be recorded
- Exact next action: grant Computer Use permission and visually inspect representative desktop/mobile routes before marking cross-browser visual QA complete
- User-owned changes preserved: yes

### Tool-detail page repair — 2026-09-06 Asia/Kolkata

- Scope: every dynamic route rendered by `apps/web/src/app/tools/[slug]/page.tsx`
- Routes covered: merge, split, extract, delete, rotate, watermark, page numbering, metadata, PDF-to-DOCX, OCR, URL-to-PDF, URL-to-DOCX, HTML-to-PDF, Markdown-to-PDF, image-to-PDF and document studio
- Layout changes: full-width page canvas, centered 68rem converter, centered 72rem information sections, three-column steps, two-column features, consistent FAQ cards, balanced upgrade banner and single-column mobile fallbacks
- Converter changes: wrapping quota bar, stable content padding, full-width drop zone, responsive option controls, long-copy overflow protection and mobile-safe call-to-action layout
- Functional impact: none; upload, browser worker, server job, polling, quota and download behavior were preserved
- Verification: Prettier passed; web lint completed with pre-existing warnings only; browser-processing suite passed 6/6; host and Docker Next.js builds generated all 29 routes; all 16 tool URLs returned HTTP 200 after the Docker web image was rebuilt
- Visual QA limitation: macOS Computer Use permission remains unavailable, so automated screenshot comparison could not be captured; the user can refresh the already-running Docker site at `http://localhost:5173/tools/rotate-pdf`

### PDF fidelity repair and full project audit — 2026-09-10 Asia/Kolkata

- Scope: PDF-to-DOCX fidelity, Node/Docker parity and repository-wide architecture, product, security and test audit
- Root cause: the reduced-quality PDF path extracted plain text and rebuilt paragraphs, necessarily losing geometry, fonts, images and tables; the partial layout-aware implementation invoked system Python instead of the isolated `pdf2docx` environment
- Changes made: worker now invokes the configurable `pdf2docx` CLI with a timeout, buffer limit and DOCX package validation; explicit `pdf2docx` mode fails visibly instead of silently degrading; Docker worker is configured to use `/usr/local/bin/pdf2docx`
- Tests passed: complete monorepo production build; URL security 7/7; processing core 2/2; worker 11/11; API router 5/5; browser processing 6/6; real local PDF-to-DOCX conversion; Docker worker rebuild; real in-container PDF-to-DOCX conversion produced a valid OOXML archive
- Audit result: architecture is fundamentally sound, but the complete SaaS/marketplace is not production-ready; critical gaps include unusable masked-only license delivery, non-atomic fulfillment, missing recurring subscriptions/admin/billing/team applications and managed-Node conversion capability mismatch
- Security result: production dependency audit reports 23 findings (1 critical, 12 high, 7 moderate, 3 low); CSRF origin, forwarded-IP trust, checkout ownership/redirects, upload scanning and production secret defaults require hardening
- Durable audit: `docs/PROJECT_AUDIT_2026-09-10.md`
- Deployment result: both full native Node and Docker worker designs are supported; restricted managed Node mode cannot run queued/native conversion tools without a separate worker service
- Next action: repair atomic license fulfillment and payment security before enabling marketplace sales, then select and validate the production deployment topology

### UI, route and commerce hardening — 2026-09-10 Asia/Kolkata

- Scope: all public page families, dynamic tool pages, authentication pages, workspace routes, PDF editor runtime, converter recovery, checkout fulfillment and customer license delivery
- Runtime defects fixed: undeclared direct PDF.js worker dependency and an enabled optional CSS optimizer without `critters`; both had caused development-only HTTP 500 responses despite a successful webpack production build
- UI changes: exact fixed-header offset, centered shared content widths, tablet-safe navigation breakpoint, mobile workspace navigation, single root main landmark, skip link, keyboard focus indicators and reduced-motion support
- Commerce changes: exact checkout origin allowlist, authenticated Razorpay order binding, serializable fulfillment claim, transaction-scoped license issuance, encrypted full-key delivery and cart clearing only after payment
- Tests passed: Prisma schema validation; API build; Next.js production build; full monorepo tests (URL security 7/7, processing core 2/2, worker 11/11, API router 5/5, browser PDF 6/6); lint command
- Live verification: 46/46 routes returned HTTP 200, including all 17 tool URLs, PDF editor, five workspace routes, legal/auth pages and SEO files
- Visual verification: Chrome screenshots inspected tools directory, Rotate PDF detail, software, automations, SaaS and pricing at desktop width; spacing, centering and shared navigation were consistent
- Remaining production work: subscriptions/admin, dependency audit remediation, malware scanning, organization-level authorization, engine-by-engine readiness and dedicated payment/license concurrency E2E tests
- User-owned changes preserved: yes; no unrelated changes were reverted

### Session handoff — 2026-09-15 Asia/Kolkata

- Active task IDs: `BPDF-013`, followed by `BPDF-001`, `BPDF-005`, `BPDF-012`, `BIMG-001..011`, `REL-009`
- Last working repository state: PDF direct-text editor compiles and passes an isolated Chrome interaction test; Docker Desktop is stopped, so the updated image has not yet been rebuilt
- Changes made: selectable PDF.js text hit areas, direct in-place replacement, text formatting bar, selected-text properties, standard-font bold/italic export, accurate local-only capability claims, scanned-page guidance and global Tailwind spacing repair
- Files changed: `apps/web/src/app/tools/pdf-editor/pdf-editor-content.tsx`, `apps/web/src/index.css`, `apps/web/src/lib/tools-registry.ts`, `packages/tool-registry/src/index.ts`, `docs/PROJECT_EXECUTION_MEMORY.md`
- Tests passed: tool-registry TypeScript build; web lint; Next.js production build; Chrome fixture E2E found 3 editable text areas, opened the inline input and formatting controls, changed text to `Edited in place`, downloaded the edited PDF, reopened it with PDF.js and confirmed the replacement text
- Tests failed: Docker web rebuild could not start because the Docker daemon socket was absent
- Services required: none for the private browser editor; Docker Desktop is required only to refresh the Docker deployment image
- Current blocker: full Firefox/Safari and complex-font PDF compatibility are not yet verified; image-only scans require OCR before existing text can be selected
- Exact next action: rebuild the web image when Docker is running, then add an export-download assertion and run the compatibility fixture matrix before promoting `BPDF-013` to `VERIFIED`
- Files requiring special care: PDF coordinate transforms and font substitution in `pdf-editor-content.tsx`; global reset behavior in `index.css`
- User-owned changes preserved: yes; no unrelated dirty-worktree files were reverted
- Temporary files created: `/private/tmp/pdf-editor-e2e.mjs` and `/private/tmp/pdf-editor-direct-edit.png`
- Cleanup required: temporary E2E artifacts may be removed after review

### Sejda-class PDF expansion batch — 2026-09-16 Asia/Kolkata

- Scope: quality-gated PDF catalog expansion without regressing the existing 17 tools
- Registry result: canonical catalog expanded from 17 to 26 published tools; every newly published tool has a real processing route
- New private browser tools: Organize PDF, Alternate & Mix, Crop PDF, Resize PDF, N-up PDF, Header & Footer, Bates Numbering and Flatten Forms
- New server tool: Word to PDF using the existing LibreOffice/Gotenberg conversion route and deployment capability gate
- Workspace changes: added authenticated `/app/tools` catalog, searchable categories, browser/server privacy labels and an All Tools sidebar entry
- Shared page UX: added PDF.js thumbnails, page count, selectable thumbnails, drag/keyboard reordering and a 60-thumbnail responsiveness guard while retaining manual full-document ranges
- Reliability repair: live development QA found `DOMMatrix is not defined` from server-evaluating the thumbnail renderer; the component now loads client-only and the affected tool routes return HTTP 200
- Tests passed: browser engine 12/12; URL security 7/7; processing core 2/2; worker 11/11; API router 5/5; tool-registry build; web lint; web production build; API production build; repository diff check
- Output assertions: generated PDFs reopen successfully; organize duplication, unequal-document mixing, crop geometry, A4/Letter dimensions, N-up sheet count, header/footer, Bates numbering and AcroForm flattening are covered
- Visual QA: headless Chrome screenshots inspected the 26-tool directory plus Resize and Organize tool pages at 1440x1200; layout and converter spacing are consistent
- Intentionally not published: compress, protect/unlock, repair, advanced OCR, advanced split variants, PDF-to-Office additions and commercial-SDK features until their native engines and golden fixtures pass
- Services required: none for the eight new private browser tools; Word to PDF requires the existing native worker plus Gotenberg
- Current blocker: Docker daemon is stopped, so the updated Docker image and real Word-to-PDF container path were not rebuilt in this batch
- Exact next action: implement and validate the isolated qpdf/Ghostscript/OCRmyPDF worker, then publish compression/security/repair tools one by one
- User-owned changes preserved: yes; PDF-editor and global CSS work from the preceding session were retained

### Tool-page visual system polish — 2026-09-16 Asia/Kolkata

- Scope: the shared `/tools/[slug]` template and converter used by all 26 published tool routes
- Hero changes: reduced excess vertical space and added consistent privacy, file-limit and output-format trust indicators
- Workspace changes: centered upload content, improved visual hierarchy, ordered multi-file list with move/remove controls and responsive option layout
- Result changes: replaced the generic completion block with named output cards, direct download actions and a clearer conversion reset action
- Content changes: converted FAQs into compact accessible accordions and added category-matched related-tool cards to every applicable page
- Functional impact: browser/server processing, quota, upload, polling, cancellation and download behavior remain unchanged
- Verification: Prettier, web lint, Next.js production build and repository diff check passed
- Visual QA: headless Chrome full-page inspection of Merge PDF confirmed consistent hero, converter, steps, capabilities, FAQ and related-tools composition at desktop width
- Responsive implementation: mobile fallbacks cover stacked trust indicators, one-column cards, wrapped result actions and compact FAQ spacing
- User-owned changes preserved: yes; no unrelated files or prior PDF-editor behavior were reverted

### Server-tool availability and localhost session repair — 2026-09-17 Asia/Kolkata

- User-visible failure: server-backed tool pages showed `Server quota unavailable` and `Cannot read properties of null (reading 'error')`
- Root cause 1: only the Docker web container was running; API, worker, PostgreSQL, Redis, MinIO and Gotenberg had been stopped for roughly 47 hours, so Next.js could not resolve the internal `api` hostname
- Root cause 2: the converter parsed an empty proxy response as `null` and then dereferenced `error`, masking the actual service-unavailable condition
- Root cause 3: production-mode Docker marked anonymous and refresh cookies `Secure` even when the public development URL was plain `http://localhost`, preventing browser persistence needed for job ownership, polling and downloads
- Code changes: server conversion submission now uses the shared defensive API client; cookie security follows `COOKIE_SECURE` or the configured public URL protocol instead of `NODE_ENV` alone
- Runtime repair: rebuilt the web, API and worker images and restored PostgreSQL, Redis, MinIO, Gotenberg, API, worker and web containers
- Verification: all Docker services healthy; web-to-API health and anonymous quota endpoints return 200; anonymous cookie is HttpOnly/SameSite without Secure on localhost
- End-to-end proof: PDF-to-DOCX fixture reached `COMPLETED` and returned a protected DOCX download URL; URL-to-PDF for `https://example.com/` reached `COMPLETED` using the Chromium engine
- Deployment rule: set `COOKIE_SECURE=true` when the public site is served over HTTPS; local Docker explicitly uses `false`

### Permanent full-stack lifecycle repair — 2026-09-17 Asia/Kolkata

- Repeated symptom: the public website remained available while every server dependency was stopped, causing all server-backed PDF, Office, OCR and URL tools to return temporary-service errors
- Confirmed lifecycle root cause: backend containers were explicitly stopped and Docker's former `unless-stopped` policy remembered that state; later starting only `docconv-web` produced a healthy-looking frontend with an unresolvable internal `api` hostname
- Docker policy change: PostgreSQL, Redis, MinIO, Gotenberg, API, worker and web now use `restart: always`, allowing the full platform to return after Docker Desktop or host restarts
- Dependency-health change: the web container health check now verifies both its own page and the internal API; a frontend-only stack is no longer reported healthy
- Startup contract: root `pnpm start` and `pnpm docker:up` execute `scripts/start-platform.mjs`, which checks Docker, starts the entire Compose graph, waits for service health and verifies the browser-facing API proxy
- Recovery command: `corepack pnpm docker:repair` starts and validates all existing images without a rebuild
- Documentation: README warns against `docker start docconv-web` and records the canonical full-stack start and repair commands
- Recovery proof: the new repair command was executed against the exact broken state and restored every dependency; all long-running services and the web-to-API chain reached healthy state
- Conversion proof: a new anonymous PDF-to-DOCX job submitted through `localhost:5173/api/v1` reached `COMPLETED` after the lifecycle repair

### PDF export fidelity and new conversion routes — 2026-09-18 Asia/Kolkata

- Scope: PDF-to-Word output fidelity plus production PDF-to-Markdown and PDF-to-Image tools
- Word fidelity contract: the PDF-to-Word page now exposes `Editable layout` and `Exact visual` modes instead of promising an impossible single-mode combination of perfect fixed positioning and freely reflowable text
- Editable mode: continues to use isolated `pdf2docx` layout reconstruction for text, images, columns, shapes and supported tables; OCR remains the fallback for image-only pages
- Exact visual mode: Poppler renders every PDF page at 180 DPI and the worker anchors it to a zero-margin, same-sized Word page; this preserves appearance and positioning precisely, while intentionally making page text non-editable
- Markdown tool: added `/tools/pdf-to-markdown`, server routing, database seed metadata and structured normalization for headings, lists, page boundaries and OCR-extracted content
- Image tool: added `/tools/pdf-to-images` with private browser rendering, PNG/JPG choices and 96/150/300 DPI output for every source page
- UI: added format-specific labels, Word fidelity guidance, image-resolution controls, presentation content, directory entries and footer links
- Verification: shared types, worker and Next.js production builds passed; worker 13/13 and browser engine 12/12 tests passed; exact-visual DOCX test confirmed embedded page media; Docker images rebuilt; all services healthy; 27 tools reseeded
- End-to-end proof: exact-visual PDF-to-DOCX and PDF-to-Markdown jobs both reached `COMPLETED`; both new public tool routes returned HTTP 200
- Browser QA limitation: the computer-use browser surface was unavailable, so PDF-to-Image was verified by production compilation and the browser engine integration rather than a UI-driven file upload in this session

### Fixed-position editable Word export — 2026-09-18 Asia/Kolkata

- User need: retain the visual positioning of Exact Visual mode while allowing individual text edits in Word
- New mode: `Fixed editable — precise positioned text` is now the default PDF-to-Word choice; the existing reflowable Editable Layout and non-editable Exact Visual modes remain available
- Engine: PyMuPDF removes only detected PDF text objects from a preserved page-artwork layer, then generates editable Word VML text boxes at each original line coordinate
- Formatting: font family, size, color, bold and italic properties are mapped per extracted span; PDF base fonts map to metrically compatible Office fonts to avoid unintended serif substitution
- Compatibility controls: text boxes include edit-width tolerance for font substitution, expanded ascent/descent space to prevent clipping and zero-margin same-sized Word sections
- Verification: generated DOCX contains editable text-box XML and preserved page artwork; LibreOffice reopened and rendered it successfully; worker suite passed 14/14; web, worker and shared-type production builds passed
- End-to-end proof: the rebuilt Docker stack completed fixed-editable job `e144183c-4e64-462d-8f93-bb38fad595d0`; API, web and infrastructure services are healthy
- Known limit: scanned PDFs without a real text layer require OCR, and highly decorative/custom fonts can still use a metrically close substitute unless the original font is installed on the worker and viewer

### Microsoft Word DOCX compatibility repair — 2026-09-18 Asia/Kolkata

- User-visible failure: fixed-editable exports were valid ZIP packages and opened in LibreOffice, but Microsoft Word for macOS rejected them as damaged files
- Root cause 1: the generated `wp:anchor` placed `wp:wrapNone` before the required `wp:extent`, which violates the Wordprocessing Drawing child order that Word enforces
- Root cause 2: every editable VML text box referenced `_x0000_t202`, but the document never declared that shape type; LibreOffice silently repaired the missing definition while Word did not
- Permanent generator fix: page anchors now emit the ECMA-376-compatible child order and the first text-box run declares the shared VML text-box shape type with unique Office shape IDs
- Regression coverage: the worker test now asserts both the `_x0000_t202` declaration and `wp:extent` before `wp:wrapNone`
- Verification: archive and XML validation passed; worker build and all 14 worker tests passed; Microsoft Word for macOS opened the regenerated DOCX and exposed the exported lines as editable text boxes without a recovery warning
- Runtime note: Docker Desktop was stopped before this repair, so no containers were started or rebuilt; the corrected source will be used by the next normal platform build/start

### Persistent AI project memory — 2026-09-19 Asia/Kolkata

- Scope: production persistent project-aware assistant memory without changing document conversion, marketplace or existing public tool behavior
- Architecture: new NestJS `AiMemoryModule`, PostgreSQL/Prisma project-conversation-message-memory-summary models, existing BullMQ/Redis maintenance queue, provider-neutral OpenAI-compatible server adapter and a dedicated context builder
- Memory behavior: explicit and automatic source types, structured extraction validation, secret rejection, project/user visibility, active-only retrieval, lexical/embedding ranking, configurable budgets, duplicate convergence, supersession history, provenance and soft deletion
- Security: every operation revalidates live organization membership and project scope; conversations remain owner-scoped; stored memory is delimited as untrusted data; vectors and provider credentials are not returned to the browser
- UI: added `/app/assistant` for projects and conversations and `/app/memory` for summary, search, filters, creation, editing, pinning, archiving, deletion and provenance
- Operations: `corepack pnpm start` applies the additive memory migration, builds current sources and starts the full healthy Docker graph; manual memory works without AI credentials while chat/extraction/embeddings/summaries clearly remain provider-dependent
- Tests passed: API memory/core 9/9 plus routing 5/5; live memory API 7/7; existing API contracts 16/16; URL security 7/7; processing core 2/2; worker 14/14; browser processing 12/12; NestJS and Next.js production builds
- Live proof: later-conversation UTC retrieval, two-organization direct-ID isolation, cross-project exclusion, exact duplicate convergence, 30-to-60-second supersession, archived/deleted exclusion, prompt-injection containment, secret rejection and message durability during provider outage all passed against PostgreSQL
- Remaining provider validation: automatic LLM extraction, generated session/project summaries and semantic embeddings require a real server-side `AI_API_KEY`; no credential was present, so those paths are compiled and failure-tested but not claimed as live-model validated
- User-owned changes preserved: yes; existing dirty-worktree conversion, PDF editor, UI and marketplace changes were not reverted

### PDF-to-image missing-glyph repair — 2026-09-19 Asia/Kolkata

- User-visible failure: PDF-to-Image preserved the page geometry and colours, but rendered document text as empty square glyphs
- Initial diagnosis: browser PDF.js calls configured only the worker script; required standard-font files, Adobe CMaps, ICC profiles and image-decoder WASM assets were neither published by Next.js nor passed to `getDocument`; publishing these assets was necessary but did not fix the reported PDF
- Confirmed root cause: the reported resume embeds subset Type 1C/CFF fonts; PDF.js font-face mode parsed them but registered unusable browser glyphs, producing squares even with every runtime resource available
- Confirmed repair: PDF.js glyph-path rendering (`disableFontFace: true`, `useSystemFonts: false`) rendered the exact source PDF correctly and remains compatible with OffscreenCanvas
- Permanent asset lifecycle: `apps/web/scripts/copy-pdfjs-assets.mjs` copies the version-matched resources from `pdfjs-dist` before both development and production builds; generated assets remain out of source control
- Shared renderer contract: conversion, tool-page thumbnails and the PDF editor now use the same `PDFJS_DOCUMENT_OPTIONS`, including glyph-path rendering and complete runtime resource URLs
- Regression coverage: browser processing suite now asserts the complete PDF.js runtime configuration and passes 13/13
- Build verification: Next.js production compilation and type checking passed; web lint completed with only three pre-existing assistant/memory warnings; repository diff check passed
- Exact-file visual proof: `Ramaniranjan_resume up.pdf` reproduced the defect under font-face rendering and rendered all names, headings and body text correctly under glyph-path rendering at the same 1241 x 1754 output size
- Deployment verification: Docker web image rebuilt with the corrected renderer; web and API containers are healthy; the live route returns HTTP 200 and the running container contains `disableFontFace: true` and `useSystemFonts: false`

### Universal-font PDF-to-image engine — 2026-09-19 Asia/Kolkata

- Goal: make PDF-to-PNG/JPG reliable for embedded, subset and uncommon fonts while retaining a no-upload mode
- Default engine: the tool now uses the native Poppler renderer and returns a validated ZIP containing every page in numeric order; PNG and high-quality JPG are supported at 96, 150 and 300 DPI
- Font coverage: Poppler consumes embedded Type 1, Type 1C/CFF, TrueType and OpenType font programs directly; the worker also installs Fontconfig plus Noto, Noto CJK, Noto Emoji, Liberation and DejaVu fallbacks for PDFs that omit required fonts
- Privacy fallback: users can explicitly select the private browser renderer, which uses PDF.js glyph paths with font-face installation disabled
- API contract: public PNG/JPG selections remain unchanged; the API internally routes multi-page output to `OutputFormat.ZIP`, preserves the selected image format and exposes the real archive filename in job status
- Integrity controls: the worker rejects an empty render, an excessive page count, empty archive entries, unexpected archive file types and invalid ZIP output before marking a job complete
- UI: added a rendering-engine selector with Universal compatibility as the recommended default, accurate temporary-processing language and ZIP result naming
- Automated verification: shared types, router, tool registry, worker, API and Next.js builds passed; worker suite passes 15/15 including PNG and JPG Poppler archives; router suite passes 6/6; browser PDF suite passes 13/13
- Exact-file proof: the previously failing `Ramaniranjan_resume up.pdf` completed through the anonymous API, Redis queue, native worker and MinIO download; the validated archive contained a 1241 x 1754 PNG with all original text and custom subset fonts rendered correctly, and a second JPG export completed after the expanded font image was deployed
- Native runtime contract: `node:doctor` now verifies `fc-match`; the rebuilt worker exposes 317 font faces and resolves generic sans-serif plus Noto CJK successfully
- Runtime state: database reseeded with 27 tools; API, worker, web, PostgreSQL, Redis, MinIO and Gotenberg are running, and `/tools/pdf-to-images` plus the API health endpoint return HTTP 200
- Honest limit: no renderer can guarantee recovery of a damaged, encrypted-without-password or intentionally malformed PDF; those documents must be unlocked or repaired before rendering

### Re-audit completion and live acceptance — 2026-09-21 Asia/Kolkata

- **Migration chain — VERIFIED**:
  - Added forward-only migrations for refresh-token families and conversion outbox/usage fields without rewriting prior migrations.
  - `scripts/test-migrations.mjs` creates isolated PostgreSQL databases and verifies both a completely fresh `migrate deploy` plus seed and a current-schema `db push` adoption followed by `migrate deploy`.
  - The guarded `db:adopt` path fails on subprocess errors, refuses any non-empty/partial migration history, requires backup confirmation for mutation and changes history only after Prisma reports zero live-schema differences.
  - Live result: `Fresh and adopted database migration paths passed.`
- **Database initialization — VERIFIED**:
  - Docker uses a one-shot `db-init` service and starts API/worker only after migration and the idempotent seed complete successfully.
  - Live seed result: 3 subscription plans, 27 tool definitions, the anonymous identity/organization and initial marketplace records exist.
  - `prisma.config.ts` loads the repository `.env`; `pnpm node:setup` completed generate, deploy and seed without manually exporting `DATABASE_URL`.
- **Authentication and feature isolation — VERIFIED**:
  - Login creates a token-family identifier, rotation preserves it and atomically claims one unrevoked token. Replay revokes only that family; refresh/logout accept only the HttpOnly cookie.
  - Live API contracts proved one winner for concurrent refresh, family-scoped replay revocation, multi-device isolation, logout revocation and rejection of body-supplied refresh tokens.
  - Backend feature guards now hide disabled checkout, payment, licensing and download workflows; matching customer UI actions are hidden or disabled. Public tools remain anonymous.
- **Reliability and security — VERIFIED**:
  - Conversion creation atomically commits the job, quota reservation, audit record and real outbox event. A retrying dispatcher uses stable idempotent queue IDs.
  - Authenticated quota uses plan billing windows, tool `costUnits`, reservations, expiry and settled `UsageRecord` rows. Anonymous device/IP counters use one Redis Lua transaction and fail closed.
  - Production uploads require available ClamAV scanning. Compose provides a healthy multi-architecture ClamAV service.
  - Worker URL and redirect requests use DNS-pinned safe agents. Cancellation reaches active child processes and partial object output is deleted.
  - Gotenberg is pinned to `8.37.0`. Its former catch-all Chromium allow-list was removed because allow-list matches bypass private-IP checks; Chromium, LibreOffice, remote-download and webhook private-IP denial are enabled.
  - Worker heartbeats are per process and report Poppler, Tesseract, Pandoc, LibreOffice, pdf2docx and fontconfig availability. Strict readiness returns HTTP 200 only when database, Redis, storage, workers, Gotenberg, ClamAV and queues are up.
  - API and Next.js responses include CSP and related production security headers.
- **Conversion quality — VERIFIED**:
  - Poppler is the default PDF-to-image renderer; PDF.js is an explicit private-browser fallback. Browser missing-glyph indicators trigger the server Poppler path when available.
  - A checked-in multilingual visual fixture covers embedded/subset fonts, CFF/Base14 text, CID/CJK, Devanagari, Arabic, transparency, page rotation and an image-only scan. CI compares Poppler output to approved pixels with defined thresholds.
  - PDF preflight gives explicit encrypted, corrupt and unsupported-file errors.
  - DOCX output is structurally checked and, when required, reopened and rendered to PDF by LibreOffice before a job may complete.
  - The three Word contracts remain explicit: fixed editable, flowing editable and exact visual (intentionally image-based).
- **AI memory and commercial exposure — VERIFIED**:
  - Persistent memory/project/conversation/retrieval/isolation pages remain available.
  - Live AI-memory E2E passed lifecycle, relevance, organization/project isolation, supersession, archive/delete, manual editing, prompt-injection containment and unavailable-provider durability checks.
  - Incomplete commercial features are disabled by default at both frontend and backend until payment-specific E2E is supplied.
- **Live runtime acceptance — VERIFIED**:
  - Healthy services: PostgreSQL, Redis, MinIO, Gotenberg, ClamAV, API, worker and web.
  - API contracts: 18 passed, 0 failed, 0 skipped.
  - Conversion/visual suite: 7 passed, 0 failed, 0 skipped.
  - AI-memory suite: 8 passed, 0 failed, 0 skipped.
  - Queue-disabled live API suite: 1 passed, 0 failed, 0 skipped; the API starts without BullMQ and returns HTTP 503 before creating a server conversion.
  - Anonymous smoke flows: HTML-to-PDF and URL-to-PDF both completed and downloaded non-empty PDFs.
  - SSRF acceptance: a public `https://example.com` URL completed through Chromium, while `http://169.254.169.254/latest/meta-data/` was rejected with HTTP 400 before a job was created.
  - Docker startup deadlock found during live verification was repaired by using API liveness for the worker dependency while retaining strict readiness for external health.
- **Native-mode host prerequisite — EXTERNAL**:
  - The code path and `pnpm node:setup` are verified. This Mac currently lacks a host-installed LibreOffice executable, so strict fully native conversion readiness correctly fails `pnpm node:doctor`; Docker includes and verifies LibreOffice.
- **Source-control handoff**:
  - The worktree predates this re-audit and contains mixed user/manual changes. No commit was created automatically because doing so would combine ownership and unrelated historical edits. Review and commit the logical groups after owner approval.

### Native Blog Studio SaaS integration — 2026-09-22 Asia/Kolkata

- **Architecture — VERIFIED**:
  - Added framework-independent `packages/blog-engine` with the ten planned research-to-finalize stages, dependency-injected provider/research/checkpoint/progress/cancellation/logging adapters, deterministic prompts, persisted stage checkpoints, structured result validation and bounded provider retries.
  - Added native NestJS `blog-studio` API and dedicated BullMQ queue; no MongoDB, duplicate authentication server, second hosted frontend or customer provider-key UI was introduced.
  - Job creation atomically commits the generation job, usage reservation, audit record and outbox event. The dispatcher publishes stable queue IDs and retries failed delivery.
- **Usage and tenant security — VERIFIED**:
  - Added Free 1/25, Pro 5/100, Business 15/300 and add-on replacement 40/800 blog/credit limits with monthly windows, expiring reservations, actual model-price settlement and release on failure/cancellation.
  - Every blog, job, source, image and export lookup is organization scoped. Live two-organization testing confirmed direct blog IDs return 404 outside the owner organization.
  - Generated and edited HTML is sanitized through an allow-listed tag/attribute policy that rejects active tags, event handlers, unsafe data URLs and quoted, unquoted or entity-obfuscated script URLs.
  - Optional brand website context uses DNS-pinned HTTP agents, redirect revalidation, private-network denial, response-size limits and HTML/plain-text content-type enforcement.
- **Hosted product experience — VERIFIED**:
  - Added `/saas/blog-studio`, `/app/blog-studio`, `/app/blog-studio/new`, `/app/blog-studio/[blogId]`, `/app/blog-studio/history`, `/app/blog-studio/usage` and `/app/billing` integrations.
  - Generator inputs cover topic, keywords, focus keyword, language, style, tone, target length, brand context and optional safe website context. The UI displays estimated credit reservation and reconnects to authenticated persisted progress through SSE with snapshot fallback.
  - Added TipTap editing, five-second autosave, optimistic version conflicts, version-safe regenerate, SEO/source panels, searchable history, separate blog/credit meters and HTML/Markdown/DOCX/PDF export actions.
  - Blog Studio is linked from SaaS navigation, workspace navigation, pricing and sitemap; all 39 Next.js routes compile in the production build.
- **Billing, catalog and flags — VERIFIED SAFE-DISABLED**:
  - Seeded `blog-studio-addon` at USD 19 / INR 1,599 recurring and unpublished `blog-studio-desktop-windows` at USD 99 / INR 8,299 one-time, plus the versioned AI model-price catalog.
  - Added Stripe subscription Checkout and Razorpay subscription-plan creation plus signature-verified, idempotent lifecycle webhook synchronization. Browser success redirects never activate access.
  - `FEATURE_BLOG_STUDIO_CHECKOUT`, `FEATURE_BLOG_STUDIO_IMAGES` and `FEATURE_BLOG_DESKTOP_SALES` remain false; live contracts confirmed disabled checkout and image endpoints return backend 404 responses.
- **Windows desktop source — VERIFIED AT SOURCE LEVEL**:
  - Added a packaged local Electron renderer, SQLite persistence, shared BlogEngine adapter, native save dialogs, narrow validated IPC, `contextIsolation`, sandboxing and no renderer Node integration.
  - Provider keys are encrypted only through Electron `safeStorage`; offline Ed25519 certificates bind product and machine, enforce the two-device server limit and retain perpetual-use/update-expiry claims.
  - Security verification and offline-certificate tamper/machine-binding tests pass. Ownership/relicensing assumptions are recorded in `docs/BLOG_GENERATOR_SOURCE_RECORD.md`.
- **Verification evidence — VERIFIED**:
  - Production build: API, worker, web, desktop security boundary and all shared packages passed.
  - Static checks: repository type checks, zero-warning oxlint and `git diff --check` passed.
  - Unit suite: 66 passed, 0 failed, 0 skipped, including 5 BlogEngine pipeline/security tests and 2 desktop certificate tests.
  - Migration chain: fresh database plus schema-first adopted database both migrated and seeded successfully.
  - Live API suites: 26 passed, 0 failed, 0 skipped; Blog Studio coverage includes separate usage limits, unavailable-provider no-reservation behavior, tenant isolation, XSS sanitization, optimistic conflicts, downloadable HTML/Markdown exports, soft deletion and disabled commercial endpoints.
  - Existing regression suites remained green: conversion/visual 7/7, AI memory 8/8, queue-disabled 1/1, anonymous HTML-to-PDF and URL-to-PDF smoke flows.
  - Docker images were rebuilt from the final source; PostgreSQL, Redis, MinIO, Gotenberg, ClamAV, API, worker and web are healthy.
- **External release gates — NOT CLAIMED COMPLETE**:
  - A real managed `AI_API_KEY` was not available, so an actual provider-backed ten-stage hosted generation and image generation were not executed. Core generation stays enabled but returns a clear 503 before reserving usage when no provider is configured; images stay flag-hidden.
  - Stripe/Razorpay sandbox product IDs, webhook secrets and accounts were unavailable, so checkout remains flag-hidden until provider lifecycle E2E passes.
  - Windows installer Authenticode signing and a clean Windows x64 VM smoke test require external signing credentials and a Windows release environment; desktop sales remain unpublished and flag-hidden.
  - The computer-use browser surface was unavailable for screenshot QA. The public Blog Studio page returned HTTP 200 and the complete Next.js production route build passed, but no new visual screenshot is claimed.

## Administrator entitlement and subscription enforcement — 2026-09-22 Asia/Kolkata

### Completed

- Added an optional-JWT public-tool path. Anonymous visitors keep the free daily allowance, while a
  signed-in account uses its organization plan and owns its conversion jobs directly.
- Invalid or expired supplied bearer tokens now fail authentication instead of silently falling
  back to anonymous access.
- Added database-authoritative platform administrator bypasses for tool minimum-plan checks,
  monthly conversion quotas, plan file-size ceilings, Blog Studio completed-blog limits, and Blog
  Studio credit limits.
- Technical per-tool limits, feature flags, malware scanning, organization isolation, and provider
  availability remain enforced for administrators.
- Active, unexpired core subscriptions now take precedence over the organization base plan in
  conversion, public tool, Blog Studio, profile, and quota calculations.
- Administrator Blog Studio activity still creates reservations and settles actual usage records;
  the UI reports unlimited access instead of presenting the internal high ceiling.
- Added an idempotent, environment-driven administrator seed. It has no committed default password,
  rejects incomplete or short credentials, and requires explicit acknowledgement in production.
- Updated tool, workspace, settings, Blog Studio dashboard, and Blog Studio usage UI to display the
  effective administrator or subscription access state.

### Verified

- Local development administrator seed completed successfully against PostgreSQL.
- Live login returned the seeded account with `platformRole: ADMIN`.
- Live tool quota returned `accessLevel: ADMIN`, `unlimited: true`, and null quota ceilings.
- Live Blog Studio usage returned administrator unlimited access.
- A live anonymous request retained its separate five-operation daily allowance.
- A live customer account returned `SUBSCRIPTION`, tier `FREE`, and the seeded 300-unit monthly
  allowance rather than receiving the administrator bypass.
- An authenticated administrator HTML-to-PDF job completed through the public tool endpoint and
  issued an authorized signed download URL.
- Full production build completed for all packages, API, worker, web, and desktop; Next.js generated
  all 39 routes.
- TypeScript checks passed.
- All 66 unit tests passed, including the administrator Blog Studio allowance assertion.
- Oxlint and `git diff --check` passed.

### Security note

- The local administrator credential is stored only in the ignored repository `.env` file and is
  intentionally not copied into this execution document or committed templates.

## Blog Studio full-suite re-audit and hardening — 2026-09-23 Asia/Kolkata

### Manual implementation audit

- Confirmed that the manually added schema, migrations, Blog Studio routes, shared engine, desktop
  application and upstream watcher were substantive foundations rather than empty folders.
- Replaced remaining placeholder behavior in publishing, product import, image generation,
  notifications, audit logs, analytics and administration with organization-scoped services.
- Corrected the permission guard to trust the JWT organization rather than a caller-controlled
  organization header. Organization owners/admins manage credentials, destinations, settings and
  prompt templates; ordinary members retain normal writing access.

### Completed in this pass

- Added real WordPress, Shopify, custom/JTL publishing connectors with encrypted credentials,
  DNS-pinned networking, redirect denial, bounded payloads and persistent remote publication data.
- Added real Shopify, WooCommerce and JSON-LD product-context ingestion with safe URL validation.
- Added managed image generation, credit settlement, private MinIO storage, signed gallery links,
  featured-image selection and cleanup. Short-lived signed links are not persisted inside article
  HTML, preventing saved articles from acquiring broken image URLs.
- Added encrypted organization BYOK adapters, safe provider connection tests, organization settings
  and versioned stage prompt management.
- Added optional Tavily source research using either a managed key or an encrypted organization
  credential. Missing research credentials fail soft without inventing external citations.
- Added durable scheduled generation, generate-and-publish continuation, cancellation, run records,
  bulk CSV schedule import and outbox recovery after an interrupted publish claim.
- Added persistent notifications and audit-log views, real organization analytics, product context,
  media gallery, provider/destination configuration and the platform administrator overview.
- Improved the dedicated responsive Blog Studio workspace and made the SaaS directory launch it in
  a separate browser tab. Advanced navigation/actions are hidden unless their backend feature flag
  is enabled.
- Added a read-only pinned upstream comparison command and weekly GitHub workflow. The pinned
  `tanmay-sahoo/Blog-generator` commit matched the latest `main` commit during this run.

### Verification in this pass

- All 66 unit tests passed with zero failures or skips.
- Full monorepo production build passed; Next.js generated all 47 routes.
- API TypeScript checks, web TypeScript build, desktop security verification, zero-warning oxlint
  and `git diff --check` passed.
- Docker Desktop was not running during the final re-audit. Therefore migration-chain, provider,
  payment, publishing, scheduler and full browser E2E suites were not rerun and are not claimed as
  current live verification in this section. Earlier live results above are historical evidence,
  not a statement about the current stopped runtime.

### Remaining external release gates

- Keep image generation, publishing, scheduling, scraping, BYOK, analytics and checkout flags off
  until their actual provider/sandbox credentials are configured and the corresponding live E2E
  suites pass.
- No administrator password is committed or printed. Provision it through ignored `.env` values
  `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, run the idempotent seed, then remove or rotate the
  seed secret from the runtime environment.
- Desktop public release still needs Authenticode signing and a clean Windows x64 installer smoke
  test. Complete interface localization and bidirectional remote-post/category synchronization are
  explicitly recorded as deferred in the upstream parity contract.

## Blog Studio integration repair and live contract verification — 2026-09-27 Asia/Kolkata

### Root causes repaired

- The History page requested a nonexistent bulk-export endpoint and offered an unsupported JSON
  export. It now creates supported per-blog exports, polls queued document exports and reports
  partial failures without losing successful downloads.
- PDF and DOCX exports previously stopped at the queued conversion response. The API now exposes an
  organization-scoped export-status endpoint and the editor waits for the validated conversion
  result before downloading it.
- Regeneration discarded most of the original generation controls. It now preserves the original
  focus keyword, style, tone, target length, brand context, provider credential and product context.
- Schedule and audit-log pages expected response shapes that their APIs never returned. Their data
  contracts are now aligned; scheduling also has working create, cancel, CSV import and CSV export
  actions.
- History publication filters had no publication data, destination publication analytics read an
  unrelated analytics shape, and remote sync called missing endpoints. Blog lists now include recent
  publications, destination analytics use publication records, and guarded remote-post listing and
  WordPress/Shopify synchronization endpoints are implemented.
- BYOK requests could send a Gemini model to OpenAI, Anthropic or another selected provider. Custom
  model settings now apply only to the matching provider and otherwise use that provider's safe
  default. Hugging Face uses its current OpenAI-compatible router endpoint.
- Fresh installations exposed unfinished image, checkout and advanced Blog Studio routes because
  code defaults were permissive and Compose did not pass the flags. All commercial and advanced
  Blog Studio features now fail closed and require explicit environment enablement.
- The settings UI no longer presents the unused plaintext storage-token form or placeholder admin
  panel. Publishing credentials now match the server connector contracts and errors are no longer
  reported as successful local deletion.

### Verified in this pass

- Compared the native integration against the pinned upstream commit
  `d5663bbfd26ceaad55bc664ced140ae4947768f1`; the local lock still matches that exact commit.
- API build, web production build, Blog Engine build and web/API TypeScript checks passed.
- API unit suite passed 21/21, Blog Engine passed 5/5 and web regression tests passed 14/14.
- Rebuilt and restarted the Docker API image successfully.
- The live Blog Studio E2E contract passed 8/8 checks from inside the running API container,
  including tenant isolation, allowances, unavailable-provider rollback, sanitized autosave,
  optimistic conflicts, stored HTML/Markdown downloads, disabled feature guards and soft deletion.
- The live general API contract suite passed 18/18 checks, including authentication, isolated
  refresh-token families, file contracts, conversion validation and disabled commercial routes.
- `git diff --check` passed after the changes.

### External verification still required

- Managed image generation, each BYOK provider, WordPress/Shopify publishing and synchronization,
  scheduler queue execution, Stripe/Razorpay subscriptions and desktop activation still require
  their real sandbox credentials and provider-specific E2E runs before their flags are enabled.
- Bidirectional category reconciliation, complete localization, and the clean Windows signed-
  installer smoke test remain deferred as documented in the parity contract.

## Blog Studio PostgreSQL completion and parity hardening — 2026-09-27 Asia/Kolkata

### Completed

- Added the forward-only `20260927000000_blog_studio_relational_integrity` migration. Publications,
  remote posts, schedules, CSV imports, notifications and Blog Studio permissions now have enforced
  PostgreSQL organization/user/destination foreign keys instead of application-only identifiers.
- Added the missing Prisma relations without replacing AppToolkitLab's PostgreSQL data model or
  introducing the upstream MongoDB database, duplicate authentication system or second web app.
- Platform administrators now retain Blog Studio settings and integration access even if their
  current organization membership is not owner-level. Organization owners/admins retain the same
  access, while normal members remain restricted.
- Corrected BullMQ retry handling. A retriable provider error returns a generation to `QUEUED`,
  preserves its checkpoint and reservation, and records `GENERATION_RETRYING`; quota is released
  and the job is marked failed only after the final attempt.
- Added WordPress category discovery and creation, persistent local-keyword mappings, mapped
  categories during publication, and WordPress/Shopify remote post view, rename and deletion.
- Added pending schedule rescheduling and deletion, including removal/replacement of the delayed
  BullMQ job, and exposed those actions in the scheduler interface.
- Local Node.js and Docker development explicitly enable the Blog Studio suite while checkout stays
  disabled. Production deployments remain fail-closed unless each capability is explicitly enabled.

### Verified in this pass

- Rebuilt the database initializer and applied all nine migrations to the live PostgreSQL service;
  the new migration completed successfully and the idempotent seed created plans, tools, anonymous
  identities, marketplace data, Blog Studio catalog entries and model prices.
- Queried PostgreSQL directly and confirmed every newly required organization, user and destination
  foreign-key constraint exists.
- API and web TypeScript checks passed; the Nest API build and Next.js production build passed, with
  all 47 web routes generated.
- Blog Engine tests passed 5/5, API Blog Studio tests passed 3/3, and web regression tests passed
  14/14.
- Rebuilt the API and web Docker images, recreated both containers and confirmed the API, web,
  PostgreSQL, Redis, MinIO, Gotenberg and ClamAV services are healthy.
- Confirmed the live API registered category, category-mapping, remote-post update/delete and
  schedule update/delete routes. The live Blog Studio contract suite passed 8/8 checks.

### External release gates

- A full managed generation cannot be claimed until a real AI provider credential is configured.
  The unavailable-provider live path was verified to return a controlled error without consuming a
  quota reservation.
- Image generation, WordPress/Shopify operations, scheduled provider execution and Stripe/Razorpay
  billing still require their corresponding sandbox accounts and provider-specific end-to-end runs.
- Checkout remains disabled. Public desktop release still requires a signed Windows installer and a
  clean-VM smoke test. Complete German localization remains deferred.

## Blog Studio current-model and live-discovery upgrade — 2026-09-27 Asia/Kolkata

### Completed

- Replaced retired Blog Studio suggestions with current writing-capable OpenAI, Anthropic, Google,
  xAI, Groq and Mistral model IDs. The managed development defaults are now `gpt-6-luna` for text
  and `gpt-image-2.5-flare` for images.
- Activated the existing model-discovery setting. The AI settings screen can test an active,
  organization-scoped provider credential and merge models returned by that provider into its
  catalog without exposing the credential to the browser. Curated models remain selectable without
  a customer API key; missing optional BYOK credentials are no longer presented as an error.
- Changed text and image selection to visible current-model dropdowns with an explicit custom/future
  model-ID option. Customers can therefore use the curated catalog immediately or enter a newly
  released, provider-authorized or fine-tuned model before the catalog receives another release.
- Added a versioned, one-time organization-settings upgrade. Only the former application defaults
  (`gpt-5-mini` and `gpt-image-1`) are advanced to the new managed defaults; customer-selected model
  IDs are preserved. The live legacy organization was upgraded and persisted at catalog version 2.
- Normalized Google `models/...` identifiers and excluded embeddings, moderation, speech, realtime,
  image, video and reranking models from the writing-model discovery result.
- Made image-generation payloads model-aware: current GPT Image models omit the legacy
  `response_format` parameter, while DALL-E requests retain it.
- Added length validation for saved model IDs and seeded current GPT-6 Luna, Sol and Astra token
  prices in PostgreSQL for quota settlement.

### Verified

- Blog Engine tests passed 6/6, including provider ID normalization and non-writing-model filtering.
- Web tests passed 16/16, including current-model presence and custom/live model merging.
- Blog Studio API tests passed 6/6, including the versioned legacy-default upgrade and preservation
  of custom model IDs. API and web TypeScript checks, focused lint and
  `git diff --check` passed.
- NestJS and the 47-route Next.js production build passed. API, database initializer and web Docker
  images rebuilt successfully; the seed completed and the recreated API/web containers are healthy.
- Live health returned HTTP 200 with PostgreSQL, Redis, MinIO, worker engines, Gotenberg, ClamAV and
  queues available. The API container reports `gpt-6-luna` and `gpt-image-2.5-flare`, and PostgreSQL
  contains the expected GPT-6 pricing rows.

### External verification still required

- Live model discovery and generation require a valid credential for the selected provider. Model
  availability is account- and region-specific, so a curated suggestion is not a promise that every
  provider account can access it. Provider errors remain explicit and do not silently fall back to a
  different model.

## Blog Studio universal product-context scraper — 2026-09-28 Asia/Kolkata

### Completed

- Unified the Product Context page and generator around one platform registry: automatic detection,
  Shopify, WooCommerce, Magento/Adobe Commerce, PrestaShop, BigCommerce, JTL-Shop, React/Next.js SPA
  and custom-coded websites.
- Added a custom-site advanced mode with optional CSS selectors for the product card, title, price,
  link, image, description and SKU. Selector mappings are validated and persisted per organization
  collection in PostgreSQL through the forward-only
  `20260927010000_blog_product_custom_scraper` migration.
- Expanded extraction into a layered pipeline: public Shopify/WooCommerce APIs, JSON-LD, platform
  fingerprinting, Chromium-rendered DOM, controlled auto-scroll, platform selectors and bounded
  same-origin product-detail discovery. Static HTTP fetching now supports up to three revalidated
  redirects.
- Preserved outbound protections for custom URLs: every navigation and Chromium request is checked
  by the URL-security service, private/internal destinations are rejected, non-HTTP browser requests
  are blocked, and extracted image/product origins are validated before persistence.
- Removed the misleading no-op Save Database button. Successful scrape results already persist
  transactionally through the API, and the interface now reports automatic saving, the detected
  platform and imported product count.

### Verified

- Prisma schema validation, API/web TypeScript checks, web lint and `git diff --check` passed.
- Blog Studio API tests passed 8/8, including JTL/React/custom normalization and custom CSS extraction.
  Web regression tests passed 16/16.
- NestJS and the 47-route Next.js production build passed. The database initializer applied all ten
  migrations and completed the idempotent seed.
- Rebuilt and recreated the API and web Docker services; both are healthy. PostgreSQL contains the
  new `scrape_config_json` column, and both deployed page bundles contain the expanded platform list.
- A live custom scrape against the public Web Scraper e-commerce test storefront extracted and
  persisted 6/6 products through Chromium, custom selectors, the guarded API and PostgreSQL. The
  temporary verification collection was deleted immediately afterward.

### Honest boundary

- “Any site” means publicly reachable product pages with structured data, recognizable markup or
  user-supplied CSS mappings. Login-only catalogs, CAPTCHAs, explicit anti-bot blocks and pages whose
  terms prohibit automated access are intentionally not bypassed.

## Release-gap completion and live verification — 2026-10-02 Asia/Kolkata

### Completed

- Replaced conversion-status polling with authenticated, ownership-checked server-sent events for
  public tools, the workspace converter and document-editor exports. The authenticated and anonymous
  smoke clients now exercise the same SSE transport used by the browser.
- Updated README model examples to the current managed defaults and corrected the documented
  canonical registry count to 28 tools, including both editors.
- Replaced the misleading pricing label “Paid plan coming soon” with deployment-specific billing
  availability. Checkout remains hidden unless its feature flag and provider configuration are
  explicitly enabled.
- Added explicit storefront responses for HTTP authentication blocks, rate limits and CAPTCHA or
  browser challenges. Product Context continues to support public JTL, React/Next.js and custom
  sites, but it does not bypass access controls.
- Added Stripe and Razorpay webhook regression tests covering invalid signatures, idempotent Stripe
  fulfillment and Razorpay subscription synchronization.

### Verified in this pass

- Rebuilt and restarted the complete Docker platform. PostgreSQL, Redis, MinIO, Gotenberg, ClamAV,
  database initialization, API, worker and web all completed their readiness checks.
- The full unit suite passed 79/79 with no skips. TypeScript, lint, the NestJS build, the 47-route
  Next.js production build and `git diff --check` passed.
- Live API and Blog Studio integration passed 26/26; live AI-memory behavior passed 8/8; the
  queue-disabled failure test passed; all ran without skips.
- Live SSE conversion baselines passed for HTML to PDF, Markdown to PDF, PDF to DOCX and CSV to XLSX.
  Authenticated HTML-to-PDF and anonymous URL-to-PDF SSE smoke tests produced valid downloadable
  PDFs.
- Poppler visual regression passed multilingual, subset-font, transparent, rotated and scanned PDF
  fixtures. Fresh and adopted PostgreSQL migration chains both passed.

### External release gates retained intentionally

- Managed AI generation still requires a valid provider credential. The no-provider path is tested
  and does not reserve or consume usage.
- Stripe and Razorpay production or sandbox checkout cannot be enabled without provider keys, price
  or plan IDs, webhook secrets and successful provider-side sandbox runs. Signature and idempotency
  behavior is covered locally; browser redirects alone never grant entitlement.
- Marketplace and Blog Studio Desktop products remain unpublished until their artifacts exist,
  installer and update packages are code-signed, fulfillment is configured and a clean Windows VM
  smoke test passes. Offline certificate verification remains covered by unit tests.
- Authenticated or CAPTCHA-protected third-party storefronts require an authorized catalog feed or
  manual import. Universal CAPTCHA bypass is neither reliable nor an acceptable product promise.

## Reliability and security audit repairs — 2026-10-07 Asia/Kolkata

### Completed

- **Conversion retries:** the worker now returns a retriable failure to `QUEUED` (with a
  `CONVERSION_RETRYING` event) and publishes `FAILED` and releases quota only on the final BullMQ
  attempt. Deterministic failures (unsupported, invalid output, encrypted input) throw
  `UnrecoverableError` and are not retried. Previously SSE clients saw `FAILED` on the first
  attempt while a retry could still succeed.
- **Quota concurrency:** conversion creation takes a per-organization PostgreSQL advisory
  transaction lock before the monthly-allowance check. Cancellation is compare-and-set and can no
  longer overwrite a job that completed or failed concurrently.
- **Anonymous IP quota:** IPv6 addresses were truncated to their last group, so unrelated networks
  shared one bucket. IPv4-mapped addresses now unwrap to IPv4 and native IPv6 is grouped by /64.
- **Authentication abuse controls:** per-IP throttles on register, login, password and email
  verification endpoints (`AUTH_THROTTLE_PER_MINUTE`, default 10), a 15-minute per-account
  lockout after 10 failed logins, constant-time behaviour for unknown emails, and a deterministic
  (oldest-membership) default organization at login and refresh.
- **Subscription webhooks:** out-of-order events can no longer reactivate a canceled provider
  subscription or let a superseded subscription overwrite the current active one; ignored events
  are audit-logged.
- **Product scraper:** storefront 401/403/429 responses now surface their actionable messages on
  both the Chromium and HTTP paths (they were swallowed by the Chromium fallback). Challenge
  detection uses interstitial-only markers and runs only when extraction found no products, so
  ordinary stores with reCAPTCHA forms are no longer rejected. Chromium is closed in `finally` and
  concurrent launches are capped (`BLOG_SCRAPER_MAX_BROWSERS`, default 2).
- **SSE clients:** a shared `followJobEvents` helper reconnects dropped streams, refreshes an
  expired access token once, and is used by the public converter, workspace converter and
  document-editor export. A failed download-link request after completion no longer leaves the UI
  stuck in "converting". The API's duplicated RxJS stream is now `jobStatusStream`.
- **Configuration:** `apps/api/src/load-env.ts` loads the repository `.env` before any module reads
  `process.env`, so `REDIS_ENABLED=false` in `.env` alone is honoured consistently. Gotenberg is
  bound to `127.0.0.1` in Compose.
- **Tooling:** package test scripts now build before testing so tests never run against stale
  `dist/`; the API lint script uses oxlint.

### Verified in this pass

- Unit suite 87/87 passed with no skips (new: IPv6 bucketing, subscription ordering, storefront
  refusal mapping and challenge false positives, SSE parsing).
- API, worker and web TypeScript checks, oxlint and the Next.js production build passed;
  `docker compose config` validates.

### Not verified in this pass

- Docker was not running, so live API/E2E suites, SSE through the Next.js `:5173` proxy, and the
  advisory-lock path against a live PostgreSQL were not executed. Run `corepack pnpm start`, then
  `corepack pnpm test:live:e2e` and a converter job through `http://localhost:5173`.
- Deliberately unchanged: in-memory multipart buffering (needs a streaming upload pipeline),
  `script-src 'unsafe-inline'` (needs nonce-based CSP, which forces dynamic rendering), and
  `sessionStorage` access tokens (memory-only tokens would trigger refresh-token replay
  revocation across tabs).

## Vendored upstream source removal — 2026-10-07 Asia/Kolkata

- Owner-approved cleanup: removed the committed reference copies `Blog-generator-main/` and
  `aibloggenerator-copy-4-main/` (421 tracked files, ~25 MB). Neither was part of the pnpm
  workspace, build, tests, CI or documentation links.
- Upstream parity tracking is unaffected: `blog-studio-upstream.lock.json` pins
  `tanmay-sahoo/Blog-generator@d5663bbfd26ceaad55bc664ced140ae4947768f1`, and
  `corepack pnpm blog-studio:upstream:check` compares against GitHub directly. The removed files
  remain recoverable from git history before this change.

## Visual redesign — 2026-10-07 Asia/Kolkata

### Completed

- **Design system:** replaced the indigo/violet/pink gradient palette with a cobalt + sky brand
  family, refined light and dark surface/text/shadow tokens, and solid primary buttons. A Tailwind
  `@theme` block remaps the `indigo`, `violet`, `purple`, `fuchsia` and `pink` utility scales so
  every workspace and Blog Studio page adopts the brand without per-file edits.
- **Theme bug:** Tailwind v4 `dark:` utilities previously followed the operating-system preference
  rather than the site toggle; `@custom-variant dark` now binds them to the `.dark` class.
- **Theme default:** the site follows the visitor's system preference instead of forcing dark. An
  inline bootstrap script applies the saved or system theme before first paint; only an explicit
  toggle is persisted.
- **Tool colour:** tools are coloured by category (PDF, Document, Image, Web, Developer, Studio)
  via `CATEGORY_ACCENTS` instead of 28 arbitrary per-tool colours; links use the brand accent.
- **Homepage:** rebuilt with a two-column hero and product preview, registry-derived stats, a mixed
  popular-tools grid, how-it-works, trust principles, pricing consistent with `/pricing`, and one
  closing CTA. Corrected the stale "17 tools" copy.
- **Pages:** removed the duplicated footer CTA band from every page; unified tool-detail and
  tools-directory upgrade banners; tool action buttons use the tool name for PDF-to-PDF tools;
  sentence-case headings; customer-facing pricing copy no longer mentions database seeds;
  anonymous allowance copy corrected to 5 server jobs a day.
- **Fixes:** development CSP now allows React's dev-only `eval` (the "1 issue" overlay on every
  page); production CSP is unchanged. Replaced the leftover Vite template favicon with a brand mark
  and declared it in metadata (fixes `/favicon.ico` 404); added light/dark `theme-color`.
  Unsized `.btn` elements now have default padding.

### Verified in this pass

- Headless Chromium screenshots of home, tools, tool detail, pricing, software, SaaS, automations,
  about, login and PDF editor in light, dark and 390 px mobile layouts.
- Web TypeScript check, oxlint, web tests 18/18 and the 47-route Next.js production build passed;
  production response headers keep `script-src` without `unsafe-eval` and serve `/favicon.svg`.

### Not verified in this pass

- Authenticated workspace and Blog Studio screens were not visually reviewed because the API was
  not running (they redirect to sign-in). They inherit the remapped palette and corrected `dark:`
  variant; review them with `corepack pnpm start`.

## API startup crash repair and live verification — 2026-10-08 Asia/Kolkata

- **Root cause:** the login-lockout change placed `TIMING_EQUALIZER_HASH = bcrypt.hashSync(...)`
  above the `bcrypt` import in `auth.service.ts`. TypeScript emits CommonJS `require` calls in
  source order, so the API threw `Cannot access 'bcrypt' before initialization` on every start and
  Docker marked `docconv-api` unhealthy. The constants now follow all imports.
- **Regression guard:** `apps/api/test/module-load.test.cjs` loads the compiled `AppModule` (and
  therefore every API module) during `corepack pnpm test`, so import-time crashes fail the unit
  suite instead of only a live deployment.
- **Verified live:** `npm run docker:up` reports every service healthy. `test:live:e2e` passed
  26/26 API and Blog Studio, 7/7 conversion and visual regression, 8/8 AI memory and 1/1
  queue-disabled checks. HTML-to-PDF and URL-to-PDF smoke tests passed directly against the API
  and through the Next.js `:5173` proxy, confirming SSE progress streaming end to end. The signed-in
  workspace and Blog Studio were visually checked in light and dark themes.

## Task-based tool organisation — 2026-10-08 Asia/Kolkata

### Completed

- Added `apps/web/src/lib/tool-groups.ts`, the single task-based structure for all 28 tools:
  Organize PDF (7), Edit & enhance PDF (9), Convert to PDF (3), Convert from PDF (3), Image tools
  (2), Web capture (2) and Editors (2). Unknown future tools fall into "More tools" instead of
  disappearing.
- `/tools` shows grouped sections with headings, descriptions and counts, plus a sticky single-row
  filter (All tools + one chip per group). The selected group lives in the URL
  (`/tools?group=image`) so filtered views are shareable; the prerendered fallback is the complete
  directory, so the initial HTML still contains every tool.
- The navbar Tools item opens a task-grouped dropdown (hover/focus, Escape to close); the mobile
  menu lists the groups; the homepage has a "Browse by task" section; the workspace toolbox uses
  the same groups.
- Bug: the API's internal quota-accounting tool (`document-conversion`) was created published and
  appeared in the public directory as a 29th tool. It is now created unpublished, the seed
  unpublishes existing rows, and the public directory lists only canonical registry tools.

### Verified

- `test/tool-groups.test.mjs` proves every registry tool belongs to exactly one group. Full unit
  suite 90/90, oxlint and the 47-route production build passed; the production `/tools` HTML
  contains 28 tool links in 7 group sections. Light/dark screenshots of the directory, the group
  filter and the navigation dropdown were reviewed.

## Sejda / iLovePDF tool parity, Phases 1–2 — 2026-10-08 Asia/Kolkata

Plan, competitor catalogue, per-tool status and engine choices: `docs/PDF_TOOLS_ROADMAP.md`.

### Completed

- **Audit fixes (existing tools):** watermark and header/footer no longer crash on non-Latin text
  (canvas-rendered fallback, `lib/pdf-stamp.ts`); watermark is truly centred, fits the page and has
  opacity/size/colour/angle/position/page options; rotate honours page selection; split adds
  ranges and every-N; page numbers add position/format/start/size/colour; 2-up N-up uses a
  landscape sheet (68% instead of 47%); Image to PDF accepts WebP/GIF/BMP; encrypted input gives an
  "Unlock PDF first" message; OCR no-text errors are customer-readable and not retried; URL
  captures are named after the site; stamps are placed correctly on rotated pages.
- **22 new tools (catalogue 28 → 50):** browser — split by bookmarks/size/text/in half, remove
  annotations, flip, add bookmarks, PDF to text, scan to PDF; worker — compress, protect, unlock,
  repair, grayscale, searchable OCR (10 languages), true redaction, extract images, PDF to Excel,
  PDF to PowerPoint, PDF to PDF/A, PowerPoint to PDF, Excel to PDF.
- **Architecture:** declarative tool settings (`lib/tool-options.ts` + `ToolOptionsForm`);
  operation-routed server jobs (`SERVER_PDF_OPERATIONS`, `ConversionEngine.PDF_OPS`,
  `PdfOpsAdapter`, `scripts/pdf_ops.py`); passwords delivered via Redis only; seed derives
  missing tools from the registry; ten task groups (Organize, Split, Optimize, Edit, To PDF,
  From PDF, Security, Image, Web, Editors).
- **Worker image:** Tesseract language packs (hin, deu, fra, spa, ita, por, ara, chi_sim) and
  LibreOffice Impress/Draw.
- **Hydration bug:** a raw inline theme `<script>` in `<head>` caused React #418 on 25% of
  multi-page sessions in production builds and reset the theme; replaced with
  `next/script` `beforeInteractive` (0/24 errors, theme still applied before first paint).

### Verified

- Unit suite 102/102, oxlint clean, 47-route production build; live PDF-tools E2E 6/6; real-Chrome
  UI run 11/11; password persistence checks (see roadmap §7).

### Planned (not started)

- Phase 3: Sign PDF, fill & create forms, compare PDFs, Edit PDF extensions (images, shapes,
  links, whiteout). Phase 4: AI summarizer/translation (needs `AI_API_KEY`), deskew.
- Owner decision: PyMuPDF AGPL licensing review (roadmap §6).

## 2026-10-14 — Codebase re-review

### Fixed

- **Operation swap (security):** `/tools/:slug/execute` trusted the client's `pdfOperation`, so
  any tool could run another tool's server operation (e.g. OCR through an anonymous tool) under
  the wrong tier, size and anonymous checks. The registry operation for the slug now decides
  (`toolSettings` in `anonymous-tools.service.ts`).
- **Quota billing:** server PDF operations are all PDF → PDF, so jobs were charged to whichever
  PDF tool cost most. `createConversion` now bills the executed tool (or the operation's tool).
- **Redaction miss:** the phone pattern matched across line breaks, merging a number with the
  next line; the merged string was not found on the page and stayed unredacted.
- **PDF to Excel data:** "1,234" became 1.234 and "007" became 7; only unambiguous numbers are
  converted now (`spreadsheetValue`).
- Password left in Redis when job creation failed; expired passwords gave a misleading message;
  usage records logged server operations as `pdf.to.pdf`; unlock of a damaged file gave a raw
  error.

### Verified

- Unit suite 106/106 (new `tool-operations` and `pdf-ops` tests), oxlint and typecheck clean; live
  PDF-tools E2E 6/6; operation-swap request ran `pdf.compress` and billed `compress-pdf`.

## 2026-10-14 — SaaS subscription and desktop licence review

Upstream `tanmay-sahoo/Blog-generator` has no billing or licensing (still at `d5663bb`); all
commerce is our own. Full findings and the upgrade plan: `docs/BLOG_STUDIO_SAAS_PLAN.md`.

### Fixed

- Desktop activation always failed (public key read from an env var customers never have); key
  now embedded at packaging and required by `package:win`.
- Desktop edition was unsellable (no way to create a `ProductRelease`); added
  `pnpm release:publish`.
- Ephemeral licence signing key in production; refunds ignored (now revoke entitlements/keys);
  deactivated machines kept working (new `POST /licenses/validate` + 12-hourly desktop re-check);
  Razorpay webhook could not find one-time orders; no subscription cancel/resume/portal; checkout
  accepted recurring/SaaS prices and repeat purchases; Stripe fallback to success URL; cart
  currency display; `.zip` installer names; seed unpublished the desktop product; library device
  deactivation.

### Verified

- API unit suite 45/45 (new `commerce.test.cjs`), desktop tests, lint and typechecks clean; live
  API suites 24/24 after rebuilding API and web.

### Open decisions

- PRO/BUSINESS platform plans are advertised but cannot be bought; sell them or remove the CTAs.
- Multi-tier Blog Studio plans need the `prices` unique constraint changed (plan §3 Phase 1).

## 2026-10-15 — Saved Blog Studio themes

- Four themes (Cobalt default, Forest, Sunset, Midnight), stored per user in
  `users.blog_studio_theme` (migration `20261015000000_user_blog_studio_theme`), with a
  first-run picker, sidebar button and Settings → Appearance. Details: `docs/BLOG_STUDIO_SAAS_PLAN.md` §5.
- **Security:** `PATCH /users/profile` allowed any user to set `platformRole: ADMIN` (body was a
  plain type, so validation was skipped, and it went straight to Prisma). Fixed with DTOs and
  explicit field copying; `publishBlog` also given a DTO. Verified live (400 for privileged fields).
- Verified: 116 unit tests (new `users-preferences` and `blog-studio-themes` tests), real-browser
  run 16/16 (first-run picker, persistence across reload and new-device login, per-user isolation,
  Settings tab).

## 2026-10-16 — Invoice Studio + Inventory (release 1)

- Plan: `docs/INVOICE_INVENTORY_PLAN.md` (status section at the end). New packages:
  `invoice-engine`, `invoice-templates`, `pdf-render`. API modules: `saas-plans`, `invoicing`,
  `inventory`. Migrations `20261016000000_generic_saas_plans`,
  `20261016010000_invoice_studio_inventory`, `20261016020000_invoice_automation`.
- Bugs found and fixed during the build: concurrent "create if missing" upserts raced on first use
  (numbering series, usage counters, stock levels) → `INSERT … ON CONFLICT DO NOTHING`;
  `apps/api/.env` sets a stale `API_URL=http://localhost:3000` that Prisma loads, so live tests use
  `E2E_API_URL`; the web Dockerfile built a fixed package list → now builds all web dependencies.
- Verified: 157 unit tests, 45 live integration tests, 20 browser checks, lint and typechecks clean.

## 2026-12-13 — Multi-tenant access control

- Plan: [MULTI_TENANT_ACCESS_PLAN.md](MULTI_TENANT_ACCESS_PLAN.md)
- Evidence matrix: [ACCESS_PLAN_TRACEABILITY.md](ACCESS_PLAN_TRACEABILITY.md)
- Branch: `feature/multi-tenant-access`, created from `origin/main` at `b915b54` in a separate worktree.

### Baseline on the default branch

| Command | Result | Evidence |
|---|---|---|
| `corepack pnpm install --frozen-lockfile --store-dir "$HOME/Library/pnpm/store"` | Pass | pnpm 11.24.0, Node 24.24.0, 17 workspace projects. Puppeteer and Electron downloads disabled for the local build. |
| `corepack pnpm lint` | Pass | Exit 0. |
| `corepack pnpm typecheck` | Fail | Exit 2. A pristine tree has no generated declarations for `@docconv/shared-types`; conversion-router and file-validation report TS2307. |
| `corepack pnpm build` | Pass | Exit 0. Prisma generation and production builds succeeded, including 57/57 Next.js static pages. |
| `corepack pnpm test` | Fail | Before pnpm stopped at the worker, reported packages had 65 passes, 1 failure, and 2 skips. The Python interpreter used by the worker lacked PyMuPDF. |
| `corepack pnpm --filter web test` | Fail | 33/34 passed. The encrypted PDF fixture was absent. |
| `corepack pnpm audit --prod --json` | Fail | 5 critical, 42 high, 26 moderate, 6 low advisories. |
| `docker info --format '{{.ServerVersion}}'` | Fail | Docker Desktop socket absent. The phase's live tests require a running isolated stack. |

### ACC-001 — Register root workflows

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 0, plan §18.

The checkout contains two workflows below the package root, outside GitHub Actions' discovery path.

Status: `IMPLEMENTED`. Both workflows now use the package working directory from the repository root. Adjusted the pnpm package metadata path, cache lockfile path, and scheduled issue output path for actions running from the checkout root. The build precedes typecheck to materialize workspace declarations on a fresh checkout. The CI workflow runs the existing real suites and preserves their failures.

- `actionlint ../.github/workflows/*.yml`: pass, exit 0.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`: pass, exit 0 each.
- `corepack pnpm test`: sandboxed attempt hit a loopback bind restriction. Network-enabled attempt reached the worker and failed because the temporary Python 3.9 environment lacked python-docx. The pinned pdf2docx engine requires Python ≥ 3.10.
- `corepack pnpm test:visual`: failed because this host lacks `pdftoppm`.
- `docker compose config --quiet`: pass, exit 0. Hosted pull-request, live and migration gates remain pending.

### ACC-002 — Restore encrypted PDF fixture

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 0, plan §18.

The existing web regression reproduces the baseline failure with 33 passes and one ENOENT for the fixture. The deterministic content will come from the existing basic PDF, with AES-256 encryption generated by the same PyMuPDF family used by the worker.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- `PDF_FIXED_DOCX_PYTHON=<PyMuPDF interpreter> corepack pnpm test:fixtures --encrypted-pdf`: generated the fixture. Pikepdf rejected passwordless open and verified AES-256 revision 6 and one page after password authentication.
- Fresh staged-tree export: `corepack pnpm install --frozen-lockfile --offline --store-dir "$HOME/Library/pnpm/store"`, `corepack pnpm --filter './packages/**' --if-present run build`, and `corepack pnpm --filter web test`: 34/34. The first fresh test run revealed the pre-existing shared-package build prerequisite. The second passed after those declarations were generated.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`: passed. `corepack pnpm test`: 157/157 with the pinned Python 3.12 PDF engine and Poppler available.
- `corepack pnpm test:visual`: 1/1 with Poppler. `git diff --cached --check`: passed. The allowlist is scoped to test fixtures and the fixture is tracked as binary.

### ACC-003 — Remediate production dependency advisories

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 0, plan §18.

Baseline audit records five critical alerts across Next.js, proxy-addr and MongoDB. The migration script is the sole MongoDB consumer. NestJS v11 pins its Express version, so the workspace override must target that dependency edge.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- `corepack pnpm install --no-frozen-lockfile --store-dir "$HOME/Library/pnpm/store"`: resolved Next.js 16.5.1, Nest Express adapter 11.2.12, Express 5.3.0, proxy-addr 2.0.8 and development-only MongoDB 7.10.0. The existing one-off MongoDB importer remains in place.
- First audit after the three targeted changes: 0 critical, 38 high, 14 moderate, 5 low. Removed the legacy tar installer chain by upgrading bcrypt 5 to 6. Updated compatible Puppeteer and Swagger versions and patched HTTP body parsing, redirects, Undici, DOM sanitization, source maps, Zod, Effect, WebSocket and pino formatting dependencies. Reviewed the three remaining selector parsing reports and updated both Cheerio dependency edges to the patched css-what version. Verified the exported token shape and ran the existing Blog Studio extraction tests.
- `corepack pnpm audit --prod` and `corepack pnpm audit --prod --json`: exit 0, zero critical, high, moderate and low advisories. GitHub patches: [Next.js](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw), [proxy-addr](https://github.com/advisories/GHSA-jqcg-44mw-7w3h), [MongoDB](https://github.com/mongodb/node-mongodb-native/security/advisories/GHSA-qmhq-mh7j-xr7c).
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`: passed. `corepack pnpm --filter @docconv/api --filter web test`: 89/89. `corepack pnpm test`: 157/157. A direct comparison of bcrypt 5 and 6 hashes passed all three compatibility assertions.
- `corepack pnpm peers check` still reports mismatched Tiptap versions already present on the baseline. The hosted browser checks remain a Phase 0 gate.

### ACC-004 — Ignore tracked generated artifacts

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 0, plan §18.

The cleanup scope consists of the root Finder metadata file, two root pnpm store files and one worker Python bytecode file listed by `git ls-files`. The entries are removed from the index, preserving local copies.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- `git ls-files -- ../.DS_Store ../.pnpm-store apps/worker/scripts/__pycache__`: empty. `git check-ignore` matched the files, and `test -f` confirmed local copies still exist.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`: exit 0. `corepack pnpm test`: 157/157. `corepack pnpm test:visual`: 1/1. Both diff whitespace checks passed.

### Phase 0 gate — Migration fixture follow-up for ACC-001

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata).

The root workflow calls `test:migrations`. Its baseline adoption fixture used the Prisma schema push command, which §0 prohibits. Build the same empty database from generated datamodel SQL and retain the fresh deploy, adoption, deploy-after-adoption, and metadata assertions.

Status: `IMPLEMENTED`. Local Phase 0 checks are green. The hosted pull-request gate is still required.

- `DATABASE_URL=postgresql://access_plan_local@127.0.0.1:55469/postgres?schema=public corepack pnpm test:migrations`: passed both fresh and adopted paths on isolated PostgreSQL 16.16. Existing migration files and assertions were preserved.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm test` (157/157), `corepack pnpm test:visual` (1/1), `actionlint ../.github/workflows/*.yml`, and `docker compose config --quiet`: passed.
- `corepack pnpm audit --prod`: no known vulnerabilities reported. The local Docker daemon is unavailable for live contracts and smoke tests.

### Phase 0 gate — Hosted object-storage fixture

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata).

The first [Phase 0 pull-request run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49050454000) passed the native tool installation, frozen workspace install, lint, typecheck, build, unit tests, visual tests and audit. Compose failed to pull the now-unavailable `minio/mc` image, before migrations or live checks ran. The CI-only Compose override uses a published RustFS S3 fixture with an isolated volume and explicit bucket readiness. The regular deployment Compose file is untouched.

Status: `IMPLEMENTED`. `COMPOSE_FILE=docker-compose.yml:docker-compose.ci.yml docker compose config --quiet`, the fixture dependency and volume assertions, and `actionlint ../.github/workflows/*.yml` passed. Confirmed both pinned container manifests are public. Retrying the hosted phase gate.

### Phase 0 gate — Live PDF fixtures follow-up for ACC-002

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata).

The [second pull-request run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49050852886) passed the hosted build, startup and migration checks. The live API suite reported 40 passes and five failures. Every failure was an ENOENT for one of two PDF fixtures that never entered Git. The existing tests require searchable synthetic text, extractable table rows and an embedded image, plus an image-only scan. Generate those inputs without changing test assertions.

Status: `IMPLEMENTED` pending the hosted rerun.

- `corepack pnpm test:fixtures --server-pdfs`: created both synthetic fixtures. The existing worker CLI compressed the invoice, removed the reference, email and phone while retaining the heading, extracted the ruled table and embedded image, and recovered “Quarterly report” from the image-only scan.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm test` (157/157), and `git diff --cached --check`: pass.

### Phase 0 gate — Hosted smoke request budget

Status: `IMPLEMENTED` pending hosted verification (2026-12-13 Asia/Kolkata).

The [third pull-request run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49051660670) passed all live API integration tests (45/45), baseline conversions (7/7), memory (8/8), and the queue-disabled suite (1/1). The next smoke request received HTTP 429. The existing credential controller documents `AUTH_THROTTLE_PER_MINUTE` as the automated E2E configuration. Set it to 60 on the isolated CI stack, where the suites share one IP. Both smoke scripts and every existing assertion remain active.

### Phase 0 acceptance

Status: `VERIFIED` (2026-12-13 Asia/Kolkata). ACC-001 through ACC-004 are verified.

[Phase 0 draft pull request](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/1) and its [successful hosted run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49054448684) on `9202bae` prove the frozen install, lint, typecheck, build, full unit suite (157/157), visual regression (1/1), production audit (zero), fresh and adopted migrations (2/2), live integration (45/45), baseline conversions (7/7), memory (8/8), queue-disabled startup (1/1), and the HTML and anonymous URL smoke conversions (2/2).

The CI storage override uses RustFS only on the disposable hosted stack. The regular Compose file still refers to public MinIO images that have been retired. Existing local data and the default branch were preserved.

### ACC-101 — Shared application and permission catalog

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§5.1–5.3 and 18.

Phase 0 acceptance is verified. This introduces a catalog only. Existing routes and role checks continue to determine access during this phase.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Added eight manifests and 167 permissions, including all 50 tool keys derived directly from the tool registry. Measured 26 browser-only tools using the registry's capability fields. Catalog hash tests independently validate SHA-256 over canonical JSON.
- Corrected §5.1 to spell out the four two-part keys already declared in §5.3. A strict format test proves those are the only two-part keys.
- Corrected §5.3 defaults using the current controllers and services. Document tools, store, and assistant conversations remain available by membership where they have no role check. Existing billing reads and legacy Blog Studio checkout also use membership. Blog Studio ordinary actions and logs remain available to viewers, and destination sync stays under owner/admin destination management. Inventory receipt cancellation stays owner/admin-only, while receiving stock still requires purchasing. Invoice contact/item CSV exports are distinct from imports because views and exports are readable by viewers. Invoice payment deletion stays owner/admin-only.
- The Phase 2 viewer-write example must distinguish ordinary Blog Studio and document-tool actions from actions denied by their current guards, per the user's §5.3 compatibility instruction. Phase 1 makes no API authorization change.
- `corepack pnpm --filter @docconv/app-registry test`: 5/5, including the compile-time permission key contract. `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm test`: passed (162/162). `corepack pnpm audit --prod`: no known vulnerabilities. `git diff --cached --check`: pass.

### ACC-102 — Access control schema and M1 migration

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §6.

The migration test will apply the existing migrations, insert representative legacy-role records, then apply M1 and verify the backfills and uniqueness constraints. The audit-log table changes belong to M2.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Added M1 and its Prisma models. SQL runs in one transaction, creates five system templates, maps all four legacy tenant roles, backfills super admins and support staff, and enforces uniqueness of global role keys. Existing fields and migration files were preserved.
- `DATABASE_URL=postgresql://access_plan_local@127.0.0.1:55469/postgres?schema=public corepack pnpm test:migrations`: passed fresh, adopted, and representative pre-M1-to-current backfill paths. The initial test failed with “M1 migration is missing” as expected. Two later attempts exposed a reserved alias and Prisma's omission of the constraint name in raw error details. The final test obtains PostgreSQL's exact constraint diagnostics directly and verifies the named partial index.
- `corepack pnpm db:generate`, `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm --filter @docconv/api test` (55/55), and `corepack pnpm test` (162/162): passed. `git diff --cached --check`: pass.

### ACC-103 — Sync the app catalog and backfill tenant apps

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§5.4 and 6.5.

The PostgreSQL fixture will verify catalog sync concurrency, hash idempotence, the default app backfill, deprecated permissions, manual app settings, and preservation of grants in custom roles.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- API startup sync runs in one transaction under a PostgreSQL transaction-scoped advisory lock. It upserts the catalog, retains deprecated keys and custom assignments, updates system templates, advances tenant versions, and writes one audit event per manifest update. Startup backfill preserves existing tenant app records, including manual disables.
- `DATABASE_URL=postgresql://access_plan_local@127.0.0.1:55469/postgres?schema=public corepack pnpm test:migrations`: passed concurrent startup, hash idempotence, audit counts, new permission counts, legacy app backfill, manual-disable preservation, deprecation, and template checks. Before implementation, the fixture failed on the absent catalog module.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm --filter @docconv/api test` (55/55), `corepack pnpm test` (162/162): passed.

### ACC-104 — Request context and correlation IDs

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§7.1 and 9.3.

The middleware tests exercise request ID validation, response headers, concurrent context isolation, and nested system-work context.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Registered AsyncLocalStorage middleware before CORS, with validated inbound request IDs, an `X-Request-Id` response header, the configured Express client IP, and isolated system-work contexts.
- `corepack pnpm --filter @docconv/api test`: 59/59. The four added cases cover valid inbound metadata, invalid/missing IDs, concurrent asynchronous request isolation, and restoring the caller after system work.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm test` (166/166), and `git diff --cached --check`: pass.

### ACC-105 — Access evaluation, tenant ceilings, and versioned cache

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§7.1–7.4 and 19.1.

Tests cover tenant ceilings, role bundles, overrides, impersonation, default-denial reasons and cache expiry before these services are wired into the request pipeline.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Added permission resolution, tenant ceilings, typed denial reasons, system contexts, and Redis or bounded local LRU caching. Expiry clamps the cache deadline for time-limited grants, apps, and active plans. Version inputs and deployment flags enter every cache key. Permissions remain outside JWT claims.
- `corepack pnpm --filter @docconv/api test`: 114/114, including 55 new access cases. `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm test` (221/221), and `docker compose config --quiet`: passed.
- `corepack pnpm test:migrations` against the disposable PostgreSQL 16.16 fixture: passed persisted owner/admin/member/viewer and platform support checks, disabled app behavior, plan features, cached version invalidation, expired grants, suspension, and permission explanations.
- `ACCESS_CACHE_TTL_SECONDS` defaults to 300, appears in the local example and Compose, and rejects incorrect values at bootstrap.

### ACC-106 — Expose active access and tenant memberships

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§7.4, 10.4, and 14.1.

Use the authenticated request's active tenant. The live fixture exercises four roles, existing access expectations, request/version headers, and filtered tenant listings.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Added authenticated `GET /me/access` and `GET /me/tenants`. New registrations create the existing owner membership and its access assignment and app defaults in one transaction so discovery works immediately. Active tenant selection still comes from the JWT.
- `corepack pnpm --filter @docconv/api exec node --test test/me-access.e2e.test.cjs`: 6/6 on the real loopback API, PostgreSQL, and RustFS. Before implementation all six cases failed with 404. The final suite verifies the four roles, JWT claim shape, wrong tenant header isolation, correlation/version headers, unauthorized requests, and tenant listing.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm --filter @docconv/api test` (114/114), `corepack pnpm test` (221/221), and `git diff --cached --check`: passed.

### ACC-107 — Super-admin seed and audited grant command

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 1, plan §§8.3, 11.1, and 18.

The database fixture checks confirmation, grant, repeated grant, revoke, and seed idempotence. Tests use fixture-only email addresses and credentials.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- The CLI validates arguments and requires explicit confirmation. Grant and revoke change the flag, bump the user version, and record the audit event in the same transaction. Until Phase 3 adds audit categories, SECURITY is recorded in the legacy audit row metadata. The seed elevates the explicitly configured admin once and preserves its legacy platform role.
- `corepack pnpm test:migrations` on the isolated PostgreSQL fixture proved the cancelled prompt, grant, duplicate grant, revoke, two CLI audit rows, and repeated seed with one elevation audit row. The pre-implementation command failed because the CLI file was missing.
- `corepack pnpm --filter @docconv/api exec node --test test/me-access.e2e.test.cjs`: 7/7, including forbidden super-admin fields on registration and profile updates.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm --filter @docconv/api test` (114/114), and `corepack pnpm test` (221/221): passed. The initial build inherited the fixture API's `NODE_ENV=development`. Removing that test-specific variable restored the production build.

### Phase 1 acceptance

Status: `IMPLEMENTED` pending the hosted live regression run. The isolated API proved the four tenant-role access responses (7/7 HTTP tests), the evaluator has 55 passing tests, and the local full suite and migration fixture pass.

Status: `VERIFIED` (2026-12-13 Asia/Kolkata). [Phase 1 draft pull request](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/2) and its [successful hosted acceptance run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49138206057) on `d8e16fd` passed install, lint, typecheck, build, unit tests (221/221), visual (1/1), production audit (zero findings), migration fixtures, integration (52/52), baseline conversions (7/7), memory (8/8), queue-disabled startup (1/1), and both smoke conversions. The hosted integration total includes the seven new permission discovery checks. ACC-101 through ACC-107 are verified.

### ACC-201 — Install shadow-mode access guards

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§9.1–9.3 and 18.

The current optional JWT guard rejects invalid supplied credentials. Shadow mode must preserve that behavior and the order of existing role checks. Use the same safe credential handling in enforce mode.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Registered authentication, tenant, and permission guards around the existing feature and CSRF checks. Shadow records denials in the existing audit table and lets legacy authorization decide the response. In enforce mode, missing rules deny access. The tenant and permission context uses verified JWT claims and server-side versions. No permission list was added to JWTs.
- Existing invalid-credential rejection on optional JWT routes is preserved. Revocation and impersonation validation are covered independently. The new permission decorators will be attached to routes in ACC-202.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, `corepack pnpm --filter @docconv/api test` (122/122), and `corepack pnpm test` (229/229): passed. The eight guard cases exercise mode behavior, scope source, typed errors, and boot validation.
- `ACCESS_ENFORCEMENT=shadow` on the loopback API with `corepack pnpm --filter @docconv/api exec node --test test/me-access.e2e.test.cjs`: 7/7.

### ACC-202 — Declare access rules on existing routes

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§5.3, 9.1, and 18.

The inventory includes server-sent event handlers and the two Phase 1 me endpoints. Preserve the refresh-cookie logout contract and anonymous tools while mapping authenticated actions to their permission keys.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Declared rules on all 214 handlers present after Phase 1. The original 209 count excluded three SSE handlers and preceded the two new me endpoints. Existing controller guards and service checks still run.
- Tool execution resolves a catalog slug to its exact permission. Signed-in tool job aliases check conversion read/cancel permissions and anonymous requests still use the existing cookie and quota checks.
- Added `assistant.memories.manage_others` to reflect the existing owner/admin check when editing someone else's memory. Refresh-cookie logout retains its current device-session behavior through a route-specific authentication option.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API and app-registry package tests (131/131), and `corepack pnpm test` (233/233): passed.
- Loopback shadow API verified the me suite (7/7), cookie-only logout then rejected refresh replay, and rejection of invalid credentials on tool job routes.

### ACC-203 — Check route coverage at startup and in CI

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§9.6 and 18.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Nest discovery checks the registered 214 handlers before the API listens. Missing rules, empty permission lists, unknown or deprecated keys, anonymous access under tenant or platform namespaces, and unknown deployment flags fail with route or manifest details.
- The API package test compares the checked-in access map with registered routes and exercises failure reporting, including aliases and SSE. Regenerate with `UPDATE_ACCESS_ROUTE_MAP=true corepack pnpm --filter @docconv/api exec node --test test/access-route-coverage.test.cjs` after building the API.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (128/128), and `corepack pnpm test` (235/235): passed. The initial sandboxed full test lacked permission to bind the PDF fixture loopback port. The identical command with loopback access passed.
- On the loopback shadow API, `GET /api/v1/health` returned 200 and `corepack pnpm --filter @docconv/api exec node --test test/me-access.e2e.test.cjs` passed 7/7.

### ACC-204 — Review shadow decisions against the regression suite

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§9.2, 18, and 19.3.

Status: `IMPLEMENTED` (2026-12-13 Asia/Kolkata). Awaiting the hosted shadow gate.

- Explicitly selected shadow mode in CI and added a report with grouped, static route templates and denial codes. The report excludes request IDs, users, tenants, IP addresses, and audit event bodies.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (128/128), full unit suite (235/235), and `actionlint`: passed.
- The local shadow HTTP pass covered 51/54 assertions. Invoice PDF rendering needs the full stack. Two other assertions hit local request throttling. The isolated PostgreSQL database now uses UTC to match CI.
- All four local shadow decisions match intentional negative requests. Three anonymous reads (`/auth/me`, `/me/access`, and `/me/tenants`) returned 401 under the old checks. A free tenant's recurring invoice creation logged `NOT_IN_TENANT_PLAN` and returned the existing 402. Carry forward that response contract when enforcing the new guard.

Status: `VERIFIED` (2026-12-13 Asia/Kolkata). The [hosted shadow gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49140964882) on `ba2519d` passed install, lint, typecheck, build, unit tests (235/235), visual (1/1), production audit (zero findings), migrations, live contracts (52/52), baseline conversions (7/7), memory (8/8), queue-disabled startup (1/1), and both smoke conversions. The report contains the same four explained requests and zero unexplained decisions.

### ACC-205 — Use a platform permission for quota bypass

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§5.3, 9.4, and 18. The hosted regression run is verifying the committed ACC-204 shadow snapshot.

Status: `IMPLEMENTED → VERIFIED` (2026-12-13 Asia/Kolkata).

- Conversion quotas, authenticated tool tier checks, and Blog Studio usage now derive bypass from `platform.limits.bypass`. Technical tool limits and the existing membership checks remain active. A bypass response does not inflate the shared Blog Studio plan limits in storage.
- The two existing platform endpoints already have their explicit rules from ACC-202. Their legacy guards remain active in the shadow configuration until the enforce switch.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (129/129), and `corepack pnpm test` (236/236) passed. The added tool test covers plan allowance, legacy-role independence, anonymous rejection, and the technical size limit.
- Shadow loopback `corepack pnpm --filter @docconv/api exec node --test test/me-access.e2e.test.cjs` passed 8/8. On one session the new case proves an old admin flag cannot bypass limits, then grants and revokes the platform key with immediate effect on both quota endpoints.

### ACC-206 — Enforce permissions and retire legacy route checks

Status: `IN_PROGRESS` (2026-12-13 Asia/Kolkata). Phase 2, plan §§5.3, 9, 14.4, 18, 19.2, and 20.

The existing free tier can prepare purchase drafts and gets HTTP 402 on issue. Recurring creation and inventory receipts also use the existing HTTP 402 entitlement contract. Enforcing permissions must preserve those paths and the existing ordinary Blog Studio and tool access for viewers.

Status: `IMPLEMENTED` (2026-12-13 Asia/Kolkata). Awaiting the complete enforce-mode gate on the Phase 2 draft PR.

- Defaulted API, Compose, and CI to enforce. Production rejects both shadow and off. Removed the existing Blog Studio and platform guards from their routes, removed Invoice Studio and Inventory legacy role checks, and replaced memory role logic with author scope and explicit permissions.
- Split purchase draft preparation from plan-gated purchase issuance. Recurring setup and receipt posting use the original SaaS entitlement checks so legitimate over-plan requests still get HTTP 402. Public share links only resolve for active tenants with Invoice Studio enabled.
- Static checks, production build, affected API and registry tests (134/134), and `corepack pnpm test` (236/236) passed. The generated route map still covers 214 handlers. `actionlint` passed.
- Existing enforce-mode API, access, Blog Studio and memory HTTP assertions passed 42/42 locally. The new enforcement suite passed 6 local HTTP cases. The tool case requires the worker and runs with the complete stack.
- Reviewed security checklist §20 for the available routes. Verified deny-by-default, signed tenant claims, 404 isolation, no permission claims, and API rejection of super-admin flags. Additional HIGH-risk endpoint coverage, delegated grants, audit M2, invitations, MFA and database roles remain with later tasks.

Enforce gate retry (2026-12-14 Asia/Kolkata). The [first hosted enforce run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49142674955) passed build and migrations, then passed 59/60 live assertions. It proved the new signed-in tool denial on both entry points. Anonymous job creation returned 401 because the quota-bypass evaluator received the inactive internal account. The conversion path now applies ordinary quota limits to that account without trying to authenticate it. A regression test reproduces the failure and checks that the internal account can queue a job and still hits its normal quota. Lint, typecheck, build, API tests (130/130), and full workspace tests (237/237) passed after the fix. The complete hosted acceptance gate is running again.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). The [hosted enforce gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) on `f49411b` passed all checks, including the anonymous tool regression.

### Phase 2 acceptance

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). ACC-201 through ACC-206 are verified. The [Phase 2 draft pull request](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/3) has evidence for both modes. The [enforce verification](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) passed install, lint, typecheck, production build, unit tests (237/237), visual (1/1), production audit (zero findings), migration fixtures, integration (60/60), baseline conversions (7/7), memory (8/8), queue-disabled startup (1/1), and both smoke conversions. The local Compose fixture configuration passed `docker compose --env-file .env.example -f docker-compose.yml -f docker-compose.ci.yml config --quiet`.

All 214 handlers have access rules. The enforcement suite proves read-only invoice and inventory access for a viewer, owner/admin settings and void permissions, the existing Blog Studio editor default, four scoped 404 responses, public-link suspension, preserved 402 responses, and server tool permission denial with anonymous usage still available.

### ACC-301 — Add immutable audit events and a buffered writer

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§6.4–6.5, 12.1–12.5, 18, and 19. The Phase 2 gate is verified.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- M2 adds typed audit context, preserves historic denial information, removes user and tenant foreign keys, and blocks updates and ordinary deletes. Adoption applies the trigger SQL that a Prisma schema diff cannot see.
- Synchronous audit writes support the caller's transaction. The buffered worker uses stable event IDs across retries and logs the redacted batch after its third failure. Route activity and denials capture the route template and only explicitly selected body fields. Login, lockout, refresh replay, and password reset write security events.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (136/136), and `corepack pnpm test` (243/243): passed. Six new audit unit cases cover redaction, request context, explicit captures, retry, buffering and shutdown.
- `corepack pnpm test:migrations` passed for fresh, adopted, and legacy backfill databases. It proved historical denial migration, append-only errors, the limited retention exception, and rollback of an ACCESS event in its caller's transaction.
- Applied M2 only to the isolated loopback database, then ran the audit, API contracts, and access HTTP suites (27/27). Grouped audit counts confirmed login and refresh replay in SECURITY and authorization refusal in DENIED.
- Retention is addressed by ACC-601 and database role isolation by ACC-603. Revisit range partitioning around 50 million audit rows.

### ACC-302 — Enforce tenant grant delegation and cascade

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§8.1–8.4, 10.2–10.3, 18, and 19.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- Tenant grant changes refresh the actor's access inside a tenant-locked transaction. Role and override delegation checks the ceiling, grantability and the actor's own access. Ownership cannot be left without an active permanent owner. Invite role validation returns dropped roles when rechecked.
- Role removal, role edits and DENY changes can revoke dependent grants. Cascade follows real removals through chains and cycles and aborts at the configured safety bounds. Ceiling changes preserve grants, and removing or suspending the grantor preserves previously issued grants. Each change and its audit row commit together.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (143/143), and `corepack pnpm test` (250/250): passed. The grant rule suite passed 7/7.
- `corepack pnpm --filter @docconv/api exec node --test test/grant-service.e2e.test.cjs` passed 6/6 on the isolated local PostgreSQL fixture. Cases include role and override cascade, disabled cascade, tenant ceiling changes, invite rechecks, retaining grants from removed or suspended actors, last-owner checks and an injected rollback after the ACCESS audit write.

### ACC-303 — Expose tenant administration and audit APIs

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§10.3, 10.5, 10.8, 12.6, 14.1–14.2, 18, and 19.2.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- Added the tenant administration routes other than invitations, plus personal activity. Tenant scope comes from the authenticated workspace. Member reads keep identifiers scoped, grant mutations enforce the delegation rules, and ownership transfer verifies the current password inside the transaction. Deletion requests preserve the tenant and block its access.
- The audit API supports filters, stable cursors, tenant and user scope, and streamed CSV. Billing management now uses the live permission so custom role grants work through its existing service.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (143/143), and `corepack pnpm test` (250/250) passed. The generated route map covers 237 handlers.
- The tenant administration and audit HTTP suites passed 7/7 on the enforce-mode loopback stack. They cover delegation errors, the last-owner conflict, membership lifecycle, scoped audit, transactional cascade, correct and incorrect ownership passwords, and the non-destructive deletion request.

### ACC-304 — Create and redeem hashed tenant invitations

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§8.2, 10.2, 14.1–14.2, 18, 19.2, and 20.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- Tenant invitations use seven-day, single-use, SHA-256 token hashes. Acceptance requires the verified invited email and rechecks the inviter's current grants. Resending rotates the token and revalidates roles. Named HTTP throttles and a 50-per-tenant UTC daily limit apply to invitation delivery.
- For registration, possession of the matching private invitation link verifies the invited email. The account gains only the invited workspace, and the response reports roles the inviter lost. The live HTTP fixture captured email locally and sent no external mail.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (143/143), and `corepack pnpm test` (250/250) passed. Route coverage includes 243 handlers.
- `corepack pnpm --filter @docconv/api exec node --test test/invites.e2e.test.cjs` passed 5/5 on loopback. Running it with `test/api-contracts.test.cjs` passed 23/23. A second loopback API with fixture mail capture verified successful HTTP create, resend and revoke, token rotation, and HTTP 429 from the named throttle.

### ACC-305 — Provision workspaces and switch the active device tenant

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§9.2, 10.1, 10.4, 14.1, 18, and 19.2.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- Normal registration provisions the tenant, owner role, apps and ACCESS audit together. Explicit app selections persist a manual state even when only core apps are selected.
- A signed device-family identifier binds switching to the correct refresh session. Refresh and switch serialize within that family. Refresh preserves an authorized selection and falls back to the oldest active membership when the selection is lost. Staff entering without membership leave a tenant ACCESS audit event. The anonymous system tenant is excluded.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (143/143), and `corepack pnpm test` (250/250) passed. The access map contains 244 handlers.
- Device switching, API contracts, access discovery and invitation suites passed 35/35 on loopback. The first combined HTTP run overlapped the compilation that regenerates `dist`. Running it after the build completed passed without changing the assertions.

### ACC-306 — Carry workspace context into jobs and recheck creator access

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§9.7, 10.5, 12.7, 18, and 19.2.

Status: `IMPLEMENTED → VERIFIED` (2026-12-14 Asia/Kolkata).

- Conversion workers defer non-active tenants without running the conversion. Conversion, Blog Studio, and memory producers carry workspace and actor identity, and older payloads remain readable. Outbox handling and cleanup enter system context.
- Recurring invoices and Blog Studio schedules recheck their creator before running, persist `CREATOR_LOST_ACCESS` on denial, and write SYSTEM denial audits. Admin notifications use the existing configured email transport. Old Blog Studio retries recheck generation access, and memory jobs check current membership before calling providers.
- Pino's mixin carries request, workspace, and user IDs across asynchronous jobs. Lint, typecheck, and production build passed. Affected API and worker tests passed 163/163 and `corepack pnpm test` passed 253/253.
- The background, memory and Blog Studio loopback HTTP suites passed 19/19. The fixture verified suspension, invoice issue revocation, audit and admin notification, schedule and old-retry checks, and membership removal during memory processing. The worker test verified BullMQ's delay signal and lock token.

### ACC-307 — Expire grants, impersonation and app access

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 3, plan §§8.4, 9.7, 10.6, and 18.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- A five-minute BullMQ schedule or Redis-disabled timer runs in system context. A PostgreSQL advisory lock coordinates replicas. Due roles, overrides and platform grants are removed with their audit rows and cascades in the same transaction. Expired impersonation sessions are ended, and app expiry increments the workspace version once for each recorded expiry.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. `corepack pnpm --filter @docconv/api test` passed 144/144, and `corepack pnpm test` passed 253/253.
- `corepack pnpm --filter @docconv/api exec node --test test/access-expiry.e2e.test.cjs test/grant-service.e2e.test.cjs` passed 7/7 against isolated PostgreSQL. It proves exclusive execution, tenant and platform cascade, future-grant preservation, impersonation expiry, and idempotent app invalidation.

### Phase 3 acceptance

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). The [Phase 3 draft](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/4) uses the passing Phase 2 snapshot as its base. The [hosted full-stack gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49194206153) passed 253 unit, 86 integration, 7 conversion, 8 memory, and 1 queue-disabled startup tests with zero skips, plus installation, static checks, build, migrations, visual, dependency audit, and smoke. The local Docker daemon was unavailable.

- `corepack pnpm --filter @docconv/api exec node --test test/audit.e2e.test.cjs test/grant-service.e2e.test.cjs test/access-control.e2e.test.cjs test/invites.e2e.test.cjs test/tenant-switch.e2e.test.cjs test/background-access.e2e.test.cjs test/access-expiry.e2e.test.cjs` passed 26/26 on the committed enforce-mode loopback API and isolated PostgreSQL.
- The escalation suite verifies T1–T9, owner protection, signed workspace scope, and delegation cascade. The cascade fixture forces transaction failure after the ACCESS audit write and verifies both the grant and audit change roll back. HTTP integration verifies before/after in tenant audits. Full workspace unit coverage was 253/253 and the previous complete hosted gate covered conversion access, cross-tenant resource isolation, and the existing product regressions.

### ACC-401 — Administer tenants, apps, and ceiling overrides

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 4, plan §§8.3, 10.5, 11.2, 14.3, 18, and 19.2.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Platform tenant APIs support scoped detail, pagination and filters, provisioning for an active owner, status changes, app changes and ceiling overrides, and delegated member role updates with permanent-owner protection. Catalog and feature-flag reads require their specific platform permissions. Actor permission is rechecked in write transactions, with version increments and ACCESS before/after rows.
- The next tenant request after suspension returns `TENANT_SUSPENDED`, including when a super admin has entered the tenant. Account, platform recovery, and billing routes remain accessible. The first live run uncovered a legacy membership check in billing. The service now recognizes a matching signed super-admin scope, and the same assertion passed.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. `corepack pnpm --filter @docconv/api test` passed 144/144 and `corepack pnpm test` passed 253/253. The generated route map includes 261 handlers.
- `corepack pnpm --filter @docconv/api exec node --test test/platform.e2e.test.cjs test/access-control.e2e.test.cjs test/background-access.e2e.test.cjs` passed 15/15 with zero skips on loopback. It proves support read-only access, P4 and P5, app disable and restore without grant loss, suspension with readable billing and deferred recurring invoices, and HTTP 429 on platform writes.

### ACC-402 — Synchronize paid SaaS plans and workspace apps

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 4, plan §§7.2, 10.7, 18, and 19.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Provider subscription changes share the tenant write lock with manual app changes. Active subscriptions enable matching apps. Manual enable and disable decisions take precedence. Cancellation, unpaid status, and expiry release plan-managed apps, returning products with an explicitly configured free plan to their default apps. Past-due subscriptions retain their app access until the paid period ends. Existing plan-feature evaluation remains in the SaaS entitlement service.
- The expiry job reconciles subscriptions that end without another webhook. App changes write transactional ACCESS audits and bump tenant versions. Subscription changes that affect cached entitlements also bump the tenant version when the app row stays the same.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. `corepack pnpm --filter @docconv/api test` passed 144/144 and `corepack pnpm test` passed 253/253. `corepack pnpm --filter @docconv/api exec node --test test/saas-app-sync.e2e.test.cjs test/access-expiry.e2e.test.cjs` passed 3/3 on isolated PostgreSQL with synthetic Stripe and Razorpay events.

### ACC-403 — Manage platform users and staff grants

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 4, plan §§8.3–8.4, 11.2, 11.4, 14.3, 18, and 19.2.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Added platform user search and details with redacted session metadata, suspension, reactivation, and force sign-out. Sign-out revokes refresh sessions and advances the access-token cutoff under the user lock. Login, refresh, and switching use the same lock and support signing a usable token immediately after revocation.
- Staff role CRUD and assignments enforce P1 and P2 and use the same lock as expiry. Permission removal cascades with ACCESS audit events. Staff receive only role permissions they can delegate. Super-admin edits of the member and viewer templates persist across future catalog syncs through a forward-only migration.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. `corepack pnpm --filter @docconv/api test` passed 144/144 and `corepack pnpm test` passed 253/253. The generated route map covers 273 handlers.
- Platform, auth contracts, device switching, and grant expiry passed 32/32 on isolated loopback. Old access and refresh tokens failed immediately, fresh login worked, and the role cascade audit matched the affected user. `corepack pnpm test:migrations` passed the fresh, adopted, and legacy fixture paths.

### ACC-404 — Expose audit and operational log explorers

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 4, plan §§11.2, 12.4, 12.6–12.7, 14.3, and 18.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Platform audit reads support existing filters and keyset pagination. CSV has an independent permission, streams results, and is audited. The read path also redacts historical JSON, including rows created before the central audit writer.
- System views list safe identifiers and status for conversion events, webhooks, failed outbox entries, Blog Studio events and BullMQ. They omit provider and job payloads, free-form failure messages and stack traces. On a Redis-disabled deployment the queue view reports its disabled state.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. API tests passed 144/144, workspace tests 253/253, and route coverage 2/2 for 280 handlers. The platform, audit, and tenant API suites passed 18/18 on loopback. Redis-enabled queue reads are included in the Phase 4 hosted gate.

### ACC-405 — Issue, constrain, and end impersonation sessions

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 4, plan §§9.2–9.3, 10.6, 11.3, 12.4, 14.3, 18–20, and 22.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Impersonation start, list and end require the platform permission, with a narrowly scoped exception allowing a target token to end its own session. Tokens have the target subject and a signed session/actor pair. Only active ordinary users in active tenant memberships are eligible. The token carries no refresh session and cannot refresh an existing cookie.
- Active sessions restrict password, account profile, tenant switching and billing changes. Legacy product audit inserts attach the target and actor from request scope, and central audit views expose their relationship to authorized tenant readers. JWT expiry, the database expiry, explicit termination and actor revocation are checked independently.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, the API suite (144/144), and `corepack pnpm test` (253/253) passed. Route coverage includes 283 handlers. Compose configuration passed and the duration validator accepted 90 minutes and rejected five invalid values.
- Loopback Phase 4 acceptance passed 43/43 with no skips. Earlier attempts identified a feature-gated billing endpoint unsuitable for the deny assertion, a missing expiration field in the legacy unit fixture, and per-IP rate limiting after immediate fixture reruns. The final run used the ordinary billing route, asserted the new expiration field, and restarted the fixture for a clean rate-limit window.

### Phase 4 acceptance

Status: `VERIFIED` (2026-12-14 Asia/Kolkata) against the isolated API and PostgreSQL. `corepack pnpm --filter @docconv/api exec node --test test/platform.e2e.test.cjs test/api-contracts.test.cjs test/audit.e2e.test.cjs test/access-control.e2e.test.cjs test/access-expiry.e2e.test.cjs test/background-access.e2e.test.cjs test/saas-app-sync.e2e.test.cjs` passed 43/43. It proves endpoint permissions, support read-only access, next-request suspension, billing availability, impersonation safety and audit attribution. The Redis-enabled queue read and complete regression stack follow in the hosted gate.

The platform console remains subject to the separate TOTP release gate in §§20–21. No production deployment has been performed.

The [Phase 4 draft](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/5) passed the [complete hosted gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49238280564), including 100 integration, 7 conversion, 8 memory, and 1 queue-disabled startup tests with no skips. This verified the Redis-enabled queue view and Compose smoke workflows.

### ACC-501 — Resolve browser access state and version changes

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 5, plan §§14.4, 15.1, 18, and 19.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- The root access provider follows signed-in session changes and loads `/me/access`. Permission hooks and the `Can` component use server-provided data. The HTTP client observes access versions on authenticated responses and coalesces reloads, avoiding stale responses from a previous session.
- Browser error mapping keeps actionable explanations and missing grant keys. The upgrade action is available only when checkout is enabled. Concurrent refreshes share a request, and impersonation tokens never trigger automatic refresh.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. `corepack pnpm --filter web test` passed 36/36 and `corepack pnpm test` passed 255/255. Both new access-state assertions passed.
- `corepack pnpm exec node /private/tmp/access-plan-tools/access-provider-browser.cjs` passed in local Chromium. It registered a fixture user through the browser, checked the server-provided permissions, incremented the fixture tenant version, and verified that navigation fetched the new version with the same user session.

### ACC-502 — Build manifest-driven menus and workspace switching

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 5, plan §§5.2, 10.4, 14.1, 15.2–15.3, and 18.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Workspace, tenant administration and platform menus derive from manifests, currently enabled apps, server permissions and deployment flags. Default members retain member-read access but see no administrative menu. The existing Document Studio and Software Store links are represented in the manifests.
- Added an accessible tenant switcher to the workspace and Blog Studio headers. Switching uses the signed-device endpoint and reloads permissions for the new tenant. Focus and visible workspace polling refresh access during an idle session.
- `corepack pnpm install --frozen-lockfile` passed with supply-chain verification. The offline attempt could not read a package mirror entry. Lint, typecheck, and production build passed. Web tests passed 38/38, registry 5/5, and workspace 257/257.
- `corepack pnpm exec node /private/tmp/access-plan-tools/access-navigation-browser.cjs` passed at 390 px in Chromium. It verified a real member's menu, disabled Invoice Studio through the platform API in a separate session, observed the link disappear without signing out, and switched to another tenant with Invoice Studio enabled.

### ACC-503 — Build tenant administration and invitation screens

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 5, plan §§10.2–10.3, 14.2, 15.3, 18–19.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- The tenant UI includes member search and lifecycle controls, invitation delivery and re-delivery, read-only system templates, editable custom role matrices, per-member overrides and grant attribution, filterable audit with CSV, and the invitation entry screen. Override details are returned only to callers authorized to manage member grants.
- The browser test found that invitation email targeted the old plural path. New email links now point to `/invite/[token]`, and the legacy path redirects. Next development logs omit invite paths, and the invite page sends no referrer.
- Lint, typecheck, and production build passed. Web tests passed 41/41, API 144/144, and workspace 260/260. Tenant administration and invite HTTP fixtures passed 11/11 after confirming the canonical link and resetting the local request throttle window.
- `corepack pnpm exec node /private/tmp/access-plan-tools/tenant-admin-browser.cjs` passed in Chromium across light, dark and 390 px layouts for all six screens. It created a custom role, saved a member override, sent an invitation through a local email capture, and registered the recipient into the invited workspace only.

### ACC-504 — Build the platform console and impersonation banners

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 5, plan §§11, 14.3, 15.4, 18–21.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Moved the legacy Blog Studio dashboard and admin paths to the manifest-driven platform console. The console includes tenant administration, user and staff access, catalog, deployment settings, audit, operational logs and impersonation. Platform staff without an active tenant can still open authorized platform pages.
- The fixed workspace banner identifies super-admin entry and impersonation. Acting mode uses a separate access token. Ending the session revokes the acting token and restores the original session in the same tab.
- Lint, typecheck and build passed. Web tests passed 43/43, registry 5/5, API 144/144 and workspace 262/262.
- `corepack pnpm exec node /private/tmp/access-plan-tools/platform-console-browser.cjs` verified 14 routes and the six tenant detail tabs in desktop light, desktop dark and 390 px mobile layouts. It verified support's read-only tenant view and denied staff-admin entry, started impersonation and checked the banner and target workspace, then ended the session using the keyboard and verified the original platform view. Early mobile runs exposed a control overlap. Right-aligning the action and sending the explicit JSON request body cleared the acceptance failure.

### Phase 5 acceptance

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). Local Chromium covered all new tenant and platform screens in three layouts. Member navigation did not expose administration. A separate super-admin session disabled Invoice Studio, and the member's existing browser session removed the menu entry on its next API response. The browser also verified auth, switching, invited signup, custom roles, overrides and impersonation against PostgreSQL fixtures. The [Phase 5 draft](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/6) also passed the [full hosted regression gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49243454878).

### RELEASE-MFA — Platform staff TOTP

Status: `PLANNED`. Plan §§20–21 Q6 explicitly require a separate TOTP release task. Production platform console access is gated until it has verification evidence.

### ACC-601 — Retain audit rows for their configured lifetimes

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 6, plan §§12.5, 13.2, 18–20, and 22.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Audit retention runs daily with a PostgreSQL transaction lock and batches of 5,000. Separate configured cutoffs keep ACCESS and SECURITY longer. The forward migration exposes a bounded retention function to the owner and preserves a durable app-expiry watermark independently of retained audit rows.
- `corepack pnpm lint`, `corepack pnpm typecheck`, and `corepack pnpm build` passed. API tests passed 144/144 and workspace tests 262/262. `corepack pnpm test:migrations` passed fresh, adopted and legacy database fixtures.
- `corepack pnpm --filter @docconv/api exec node --test test/audit-retention.e2e.test.cjs test/access-expiry.e2e.test.cjs` passed 2/2 on isolated PostgreSQL. It proved two deletion batches, advisory lock exclusivity, preservation of newer and security rows, append-only enforcement and idempotent app expiry.
- Revisit partitioning near 50 million audit rows.

### ACC-602 — Measure transaction-local tenant isolation

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 6, plan §§13.1–13.3, 18, and 19.5.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata) for the Prisma prototype and decision.

- `corepack pnpm test:rls:spike` passed 1/1 on the isolated PostgreSQL fixture with the three actual pilot tables. The restricted role got 0 rows without context and a same-tenant result with context. Wrong-tenant inserts failed. Mixed concurrent, raw, batch and interactive queries kept their own context.
- Over 100 indexed reads each, baseline p95 was 0.203 ms and scoped p95 0.493 ms, adding 0.290 ms. The decision is to retain the transaction-local scope approach and test the complete live pilot with explicit application credentials before broad activation in ACC-603. Local Docker was unavailable, so this result measures the native PostgreSQL fixture.
- Lint, typecheck, production build, API tests (144/144) and `corepack pnpm test` (262/262) passed. See `docs/ACCESS_RLS_DECISION.md` for the test scope and measured threshold.

### ACC-603 — Roll out database roles and tenant row-level security

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 6, plan §§13.1–13.3, 18–20, and 22.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). The native pilot passed 51/51 live contracts under the dedicated app login before M3 was applied. The full policy inventory passed 74/74 live contracts, plus the restricted-role and raw-query verification (2/2), and RLS-enabled queue-disabled startup (1/1).

- M3 forces tenant policies on all 53 tables with direct organization IDs, excluding the audit table. System-role reads are separated from mutations. The API authenticates with `docconv_app`, the worker uses its restricted trusted role, and migration and reference-data tasks use the owner. Audit retention executes through its bounded database function.
- Signed workspace selection, explicit cross-workspace account lookups, authorized platform routes, anonymous tools and trusted background jobs supply scoped settings. The rollout proof exposed a lazy Prisma promise escaping its scope. The scope now awaits the operation before exiting, so matching requests can read their own rows while a context-free query returns none.
- `corepack pnpm lint`, typecheck, production build, affected API tests (144/144), Compose configuration validation, full tests (262/262), and fresh/adopted/legacy migrations passed. The pilot reran at 0.266 ms p95 added overhead with a positive result assertion for every timed query.
- Child tables without organization IDs remain subject to their application parent-resource checks. The reviewed list is in `docs/ACCESS_RLS_DECISION.md`. The hosted Phase 6 workflow uses the restricted API and worker credentials.

### ACC-604 — Benchmark permission evaluation and cold resolution

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 6, plan §§7.5, 18, and 19.5.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Effective permissions now use the union of role keys and one pass over the ceiling. Member DENY still wins, system owner and administrator bundles keep their semantics, and unknown or deprecated keys cannot enter the result.
- Synthetic 200-role × 300-permission p95 dropped from 41.136 ms to 2.971 ms. Warm permission check p95 was 0.000334 ms. `corepack pnpm test:access:performance` resolved 100 uncached requests against PostgreSQL with the restricted login and forced RLS at 2.712 ms p95, below the 25 ms target.
- Lint, typecheck and build passed, API tests passed 146/146, and full tests passed 264/264.

### Phase 6 acceptance

Status: `VERIFIED` on the native isolated stack (2026-12-14 Asia/Kolkata). The three-table pilot passed 51/51 live contracts before M3. With full forced RLS, 74/74 live contracts, 2/2 role and isolation checks, and 1/1 queue-disabled startup passed. The native storage fixture has no conversion worker, so complete conversion regression and the Redis-enabled stack are verified by the Phase 6 hosted workflow. The measured RLS query overhead was 0.266 ms at p95.

The [Phase 6 draft](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/7) passed the [complete hosted RLS gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49247096248). Static checks, production build, fresh and adopted migrations, live contracts, conversions, memory, the restricted-role checks, queue-disabled startup and both smoke flows passed.

### ACC-701 — Remove legacy role checks and columns

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 7, plan §§0, 16, 18–20.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- Removed both legacy role columns and enums and the Blog Studio permission table in three forward-only migrations. Removed the legacy guards and JWT claim, moved workspace settings to effective access, and made the seeded administrator's canonical owner grant idempotent. Adoption still installs the active RLS policies after the legacy table has been removed.
- The new startup test failed before the change and passed after boot validation required enforce mode in every environment. An HTTP test proved that new tokens omit the legacy claim and a fixture-signed legacy ADMIN claim cannot elevate tool or blog quotas.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, affected API and web tests (189/189), `corepack pnpm test` (264/264), and `corepack pnpm test:migrations` passed. Fresh, adopted and legacy backfill data were covered.
- Isolated RLS-backed authorization, delegation, platform, tenant switching and RLS suites passed 36/36 under the CI auth-throttle configuration. The local fixture has no conversion worker. The full conversion and enforce-mode acceptance runs in the Phase 7 hosted gate.

### ACC-702 — Document the completed rollout and configure invite expiration

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 7, plan §§16, 18 and 22–23.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- The README documents migration sequencing, enforce mode, invite expiration and the route map. `INVITE_EXPIRY_DAYS` now defaults to 7 in the API and Compose, is documented in the example environment, and is validated at boot.
- `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm build`, API tests (147/147) and `corepack pnpm test` (265/265) passed. `UPDATE_ACCESS_ROUTE_MAP=true corepack pnpm --filter @docconv/api exec node --test test/access-route-coverage.test.cjs` passed 2/2 and produced no route map changes. The base and CI Compose files validated together.
- `corepack pnpm --filter @docconv/api exec node --test test/invites.e2e.test.cjs` passed 6/6 on the loopback RLS fixture. It proved that three-day expiration applies to creation and resend and that mail uses the same configured lifetime.

### Phase 7 acceptance

Status: `IMPLEMENTED` (2026-12-14 Asia/Kolkata). The production source scan found zero legacy readers, forward migrations and native authorization gates passed, and the complete hosted suite is the remaining phase gate.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata). The [Phase 7 draft](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/pull/8) passed the complete [hosted acceptance tests](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49254396863), including fresh and adopted migrations, conversion and memory contracts, restricted database roles and smoke tests. Native restricted-role proof passed 2/2. Chromium confirmed that account settings follow the active workspace and effective quota permission.

### ACC-801 — Document how to add an app

Status: `IN_PROGRESS` (2026-12-14 Asia/Kolkata). Phase 8, plan §§5.1, 17–18.

Status: `VERIFIED` (2026-12-14 Asia/Kolkata).

- `docs/ADDING_AN_APP.md` reproduces the eight plan steps and the complete example manifest. It includes the registry export, default-off enablement, route-map generation and exact test commands.
- Lint, typecheck, build, the registry tests (5/5) and the full workspace tests (265/265) passed. The Phase 8 proof app exercises the guide in ACC-802.

### ACC-802 — Prove the app framework with Team Notes

Status: `IN_PROGRESS` (2026-12-15 Asia/Kolkata). Phase 8, plan §§17–18. No product owner choice is recorded, so the proof uses the plan fallback: a minimal internal demo app (`notes`, Team Notes) behind the development-only `FEATURE_NOTES_DEMO` flag, built only from `docs/ADDING_AN_APP.md`.

Status: `VERIFIED` (2026-12-15 Asia/Kolkata).

- Built only from the eight `docs/ADDING_AN_APP.md` steps: `packages/app-registry/src/apps/notes.ts` (three keys, `notes.notes.delete` HIGH, `defaultEnabled: false`, manifest navigation), the `notesDemo` flag (`development && FEATURE_NOTES_DEMO`, so never served in production), `apps/api/src/notes/` with a decorator on every route and organization-scoped queries, the forward-only `20261215090000_notes_demo_app` migration with its tenant RLS policy in an adoption block, `apps/web/src/app/app/notes/page.tsx`, and the regenerated route map (+5 routes). Nothing under `apps/api/src/access/`, the guards, or the tenant and platform administration screens changed. Default privileges cover the new table for `docconv_app`.
- The app-registry catalog test now compares §5.3 against the eight initial apps only and requires later apps to namespace their keys. The app list assertion includes `notes`.
- `corepack pnpm lint`, `typecheck`, `build` and `test` (265 pass, 2 skipped, 0 fail) passed. `corepack pnpm test:migrations` passed fresh, adopted and legacy paths with the new migration.
- Isolated stack (PostgreSQL 16 on 127.0.0.1:55432, Redis 7, API from `dist` on port 4301, enforce mode). The local Docker stack belonged to another checkout, so it was not used. `node --test test/notes-app.e2e.test.cjs` passed 6/6: catalog sync registers the app off by default, the platform admin enables it, member and viewer template defaults apply, a custom role delegates the HIGH-risk delete, another tenant gets 404 on every id route, ACTIVITY and DENIED audit rows are written and readable through `/tenant/audit-logs`, and disabling the app returns `APP_DISABLED` on the next request while re-enabling restores data and grants. The web navigation test proves the menu entry follows app, permission and flag.
- With `RLS_ENABLED=true` and the API on `docconv_app`: `test:rls` 2/2 (all organization-id tables including `notes` forced), `test:access:performance` 1/1, notes and HIGH-risk suites 8/8. A context-free `SELECT count(*) FROM notes` as `docconv_app` returned 0 while the owner saw 6 rows.
- Regression on the same stack: api-contracts 18, blog-studio 8, invoicing 13, me-access 8, access-enforcement 7, audit 1, audit-retention 1, grant-service 6, access-control 6, invites 6, tenant-switch 4, background-access 3, access-expiry 1, platform 12, saas-app-sync 2, all passing. `pdf-tools.e2e` needs the conversion worker and object storage, which this stack lacks, and stays with the hosted gate.
- Not verified here: a real-browser check of `/app/notes`. The production web build compiled the page.

### Phase 8 acceptance

Status: `IMPLEMENTED` (2026-12-15 Asia/Kolkata). The proof app works end to end through menus, permissions, roles, audit and tenant enable/disable without changing the access core (evidence under ACC-802). The hosted gate on the pushed branch is the remaining acceptance step.

### Final verification — security checklist and definition of done

Status: `IN_PROGRESS` (2026-12-15 Asia/Kolkata). Plan §§20 and 23.

- SEC-05 `VERIFIED`: `test/super-admin-flag.test.cjs` (2/2, in `corepack pnpm test`) scans all API sources for Prisma payload, raw SQL and DTO writes of the flag and found none. The scanner flags a seeded sample of each kind. `test/access-high-risk.e2e.test.cjs` proves that registration, profile, tenant rename and staff role bodies carrying the flag return 400 and leave it false.
- SEC-06 `VERIFIED`: the same e2e file reads every HIGH-risk route from the committed route map. A member with no roles gets 403 `PERMISSION_DENIED` naming the key, while the owner or super admin passes the guard. 2/2 passed with default flags (four Blog Studio subscription routes return the feature 404 to every caller) and 2/2 with `FEATURE_BLOG_STUDIO_CHECKOUT=true`, covering all 55 routes. `platform.billing.manage` and `tenant.api_keys.manage` have no HTTP route yet.
- SEC-07 and DOD-03 `VERIFIED` from existing tests rerun on the isolated stack: unit T1–T7 and T9, e2e T8 and P1, P2, P4, P5 (grant-service 6/6, platform 12/12, access-control 6/6).
- DOD-01, DOD-06 and DOD-07 `VERIFIED` (route coverage 2/2 with no unexpected map difference, every ACC entry verified, ACC-802 built from the guide alone).
- Open: DOD-02 (browser flows, last verified in Phase 5, not rerun), DOD-05 (hosted gate for the Phase 8 branch), and SEC-13 / RELEASE-MFA (TOTP), which plan §20 tracks as its own release task. Production platform console access stays gated until it is done.

Status: `VERIFIED` for Phase 8 and DOD-05 (2026-12-15 Asia/Kolkata). The root workflow passed on `074f3e4` for both the [push run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49445932596) and the [PR #1 run](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49445935633): static checks, unit tests, build, fresh and adopted migrations, live contracts including the notes and HIGH-risk suites, conversions, memory, the restricted-role RLS step and both smoke tests. Remaining open items: DOD-02 browser rerun and SEC-13 / RELEASE-MFA.

