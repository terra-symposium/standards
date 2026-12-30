# @terra-symposium/standards-reporting

## 0.9.0

### Minor Changes

- Make full responsive evidence slides show test descriptions, actual viewport timings, semantic warning and failure tones, and clear nonvisual applicability. Keep screenshot-only mode unchanged unless consumers opt into full reports. Normalize native Playwright string reporters to valid tuples while preserving configured options and existing shared evidence reporting.

## 0.8.2

### Patch Changes

- c273ff3: Omit uniform screenshots from generated evidence while preserving test results and adding a visible diagnostic.

## 0.8.0

### Minor Changes

- Consolidate Hygiene capabilities under one package with named subpath exports and publish the separate runtime, reporting, and testing packages under one-word names.
- Use the shared Styling hue palette and Authentic Sans in generated screenshot and test-report slideshows.
- Add configurable test, page, and operation timing budgets to shared Playwright evidence reporting and expose the settings through `hygiene.json`.

## 0.7.0

### Minor Changes

- bb23d8e: Allow browser suites to collect only explicitly tagged viewport scenarios from a custom viewport catalog.
- d00b64a: Persist Playwright screenshots across runs and rebuild the default PowerPoint from the accumulated evidence folder.

### Patch Changes

- dba6980: Aggregate expected and completed screenshot coverage across sequential viewport processes that share one logical run ID.
- c88abb6: Combine repository Reporting workbooks into one workbook while preserving each repository's detailed sheets and screenshot evidence.
- f7eb164: Keep current screenshot decks aligned with the test and viewport inventory while labeling retired captures as historical.
- dba6980: Build finalized screenshot decks from the current logical run while preserving full-folder regeneration for historical and subset captures.
- 2e1bf7f: Select multiple active Playwright runs per repository when rebuilding a screenshot deck, preserving older captures as historical.
- 69891cf: Rebuild screenshot-only PowerPoints from nested repository capture folders and keep the newest screenshot for repeated scenario/viewport runs.
- 9e726b3: Select the latest captured Playwright run independently for each repository when building a multi-repository screenshot deck.
- dba6980: Defer screenshot-only slideshow rebuilds until the final viewport process in a shared matrix run.
- dba6980: Mark screenshots from prior Playwright runs as historical in regenerated slideshow decks.

## 0.6.2

### Patch Changes

- fc41d9a: Persist stable screenshot and run identities across partial viewport processes, label prior captures as historical, and defer screenshot deck generation until the matrix is finalized.

## 0.6.1

### Patch Changes

- 4486044: Aggregate expected and completed screenshot coverage across sequential viewport processes that share one logical run ID.
- 27167fa: Compose existing Playwright project filters with declared viewport tags so ownership filters and viewport selection can be used together.
- 7770132: Defer screenshot-only slideshow rebuilds until the final viewport process in a shared matrix run.
- b369903: Mark screenshots from prior Playwright runs as historical in regenerated slideshow decks.

## 0.6.0

### Minor Changes

- 3375c1d: Allow Playwright scenarios to declare their selected viewport projects and supply a custom viewport catalog while preserving the existing all-viewport default.

### Patch Changes

- 59196ba: Resolve screenshot sidecar paths relative to the capture directory when regenerating a slideshow.

## 0.5.0

### Minor Changes

- d00b64a: Persist Playwright screenshots across runs and rebuild the default PowerPoint from the accumulated evidence folder.

## 0.4.0

### Minor Changes

- Add keyed screenshot capture fixtures and responsive screenshot-only slideshow output.

## 0.3.0

### Minor Changes

- Add reusable Playwright evidence fixtures and neutral spreadsheet and slideshow reporters for Terra repositories.

## 0.2.2

### Patch Changes

- Add configurable Playwright load timing budgets and reporting.

## 0.2.1

### Patch Changes

- Remove a duplicate Playwright fixture alias and sanitize control characters in evidence text.

## 0.2.0

### Minor Changes

- Add a shared responsive Playwright config helper that runs regular projects at all six default viewports, captures full-page screenshots, and produces consolidated responsive slides and spreadsheet results.
