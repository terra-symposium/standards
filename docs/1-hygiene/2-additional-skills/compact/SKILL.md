---
name: compact
description: Compact source structure, shared UI classes, and generated files safely.
skill: true
---

# Compact

Use this skill for behavior-preserving source compaction and safe removal of unused generated output. Read the [complete workflow](/1-hygiene/2-additional-skills/compact/) and inspect the current repository instructions and working tree before editing.

When compacting Docs Markdown or MDX, preserve registered blocks and their data. Read the Docs [Leaf authoring guide](/0-consumer/1-authoring/1-leaf/) and [Blocks reference](/0-consumer/1-authoring/2-blocks/), then inspect the Nodes fixture and target host. Use `<Nodes>` for process flows, dependencies, hand-offs, or state transitions; never replace it with styled HTML, text arrows, or SVG. Follow the documented file-specific syntax: Markdown uses JSON array attributes; MDX uses JavaScript array props. Keep objects on one line, use the matching Prettier ignore only when needed, and verify the rendered diagram.
